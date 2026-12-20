package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"sync"
	"time"
)

func external(ctx context.Context, url string, dst any) bool {
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, "GET", url, nil)
	if err != nil {
		return false
	}
	req.Header.Set("User-Agent", "Panaah/1.0 (Delhi winter shelter coordination)")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return false
	}
	defer res.Body.Close()
	return res.StatusCode == 200 && json.NewDecoder(io.LimitReader(res.Body, 65536)).Decode(dst) == nil
}

type conditions struct {
	Time       int64    `json:"time"`
	Temp       *float64 `json:"temperature_2m"`
	Visibility *float64 `json:"visibility"`
	Code       *int     `json:"weather_code"`
}

var forecast struct {
	sync.Mutex
	next int64
	last conditions
}

func weather(w http.ResponseWriter, r *http.Request) {
	forecast.Lock()
	defer forecast.Unlock()
	now := clock()
	if now >= forecast.next {
		forecast.next = now + 120
		var data struct {
			Current conditions `json:"current"`
		}
		if external(r.Context(), "https://api.open-meteo.com/v1/forecast?latitude=28.61&longitude=77.21&current=temperature_2m,visibility,weather_code&timeformat=unixtime", &data) {
			c := data.Current
			if c.Time >= now-3600 && c.Time <= now+900 && c.Temp != nil && c.Visibility != nil && *c.Visibility >= 0 && c.Code != nil {
				forecast.last = c
				forecast.next = now + 900
			}
		}
	}
	if now-forecast.last.Time > 3600 {
		fail(w, 503, "Weather unavailable.")
		return
	}
	reply(w, 200, forecast.last)
}

var routing struct {
	sync.Mutex
	next time.Time
}

func (a *server) road(w http.ResponseWriter, r *http.Request) {
	var q struct {
		location
		Code string `json:"code"`
		Mode string `json:"mode"`
	}
	if !inputJSON(w, r, &q) {
		return
	}
	profile := map[string]string{"walking": "foot", "driving": "car"}[q.Mode]
	if profile == "" || !q.delhi() {
		fail(w, 422, "Choose a Delhi origin and travel mode.")
		return
	}
	data, err := a.latest(r.Context())
	if err != nil {
		fail(w, 503, "Report unavailable.")
		return
	}
	for _, s := range data.Sites {
		if s.Code != q.Code || !s.located() {
			continue
		}
		routing.Lock()
		if time.Now().Before(routing.next) {
			routing.Unlock()
			w.Header().Set("Retry-After", "2")
			fail(w, 429, "Wait two seconds before requesting another route.")
			return
		}
		routing.next = time.Now().Add(time.Second)
		routing.Unlock()
		url := fmt.Sprintf("https://routing.openstreetmap.de/routed-%s/route/v1/driving/%.5f,%.5f;%.5f,%.5f?overview=false", profile, q.Lon, q.Lat, s.Lon, s.Lat)
		type route struct {
			Distance float64 `json:"distance"`
			Duration float64 `json:"duration"`
		}
		var res struct {
			Code      string
			Routes    []route
			Waypoints []struct{ Distance float64 }
		}
		if !external(r.Context(), url, &res) || res.Code != "Ok" || len(res.Routes) == 0 || len(res.Waypoints) != 2 || res.Waypoints[0].Distance > 250 || res.Waypoints[1].Distance > 250 || res.Routes[0].Duration <= 0 {
			fail(w, 503, "Road estimate unavailable. Check the route manually.")
			return
		}
		reply(w, 200, res.Routes[0])
		return
	}
	fail(w, 422, "Reported location required.")
}
