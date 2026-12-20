package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"os/exec"
	"time"

	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/lambda"
)

//go:embed anchors.json
var anchors []byte

const geoKey = "ops:geography:v1"
const feedKey = "ops:dusib:v1"

type profile struct {
	Name      string  `json:"name"`
	District  string  `json:"district,omitempty"`
	Purpose   string  `json:"purpose,omitempty"`
	Quality   string  `json:"quality"`
	Lat       float64 `json:"lat,omitempty"`
	Lon       float64 `json:"lon,omitempty"`
	Anchor    string  `json:"anchor,omitempty"`
	Ref       string  `json:"ref,omitempty"`
	Place     string  `json:"place,omitempty"`
	AreaPlace string  `json:"areaPlace,omitempty"`
}

func (s profile) point() location { return location{s.Lat, s.Lon} }
func (p location) delhi() bool {
	return p.Lat >= 28.4 && p.Lat <= 28.89 && p.Lon >= 76.83 && p.Lon <= 77.36
}
func (s profile) located() bool {
	return s.point().delhi() && (s.Quality == "reported" || s.Quality == "reversed")
}

type shelter struct {
	profile
	Nights   []*int `json:"nights,omitempty"`
	Code     string `json:"code"`
	Type     string `json:"type"`
	Capacity *int   `json:"capacity"`
	Occupied *int   `json:"occupied"`
	Free     *int   `json:"free"`
	Incoming int    `json:"incoming"`
}

func (s shelter) available(extra int) *int {
	if s.Capacity == nil {
		return nil
	}
	n := *s.Capacity
	used := n - n/4
	if s.Occupied != nil {
		used = *s.Occupied
	}
	free := max(0, n+n*extra/100-used-s.Incoming)
	return &free
}

type report struct {
	Dates         []string  `json:"dates,omitempty"`
	DemandVersion int       `json:"demandVersion"`
	Date          string    `json:"date"`
	Period        string    `json:"period"`
	Retrieved     int64     `json:"retrieved"`
	Stale         bool      `json:"stale"`
	Sites         []shelter `json:"sites"`
}
type feedCache struct {
	Next       int64
	Refreshing bool
	Last       *report
}

func seedGeo(hosted bool) (map[string]profile, error) {
	path := "../web/public/directory.json"
	if hosted {
		path = "web/directory.json"
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var base struct {
		Sites []shelter `json:"sites"`
	}
	var refs map[string]profile
	if json.Unmarshal(b, &base) != nil || json.Unmarshal(anchors, &refs) != nil || len(base.Sites) != 383 {
		return nil, errors.New("invalid geography")
	}
	geo := map[string]profile{}
	for _, s := range base.Sites {
		p := s.profile
		if a, ok := refs[s.Code]; ok {
			if p.located() || a.Name != s.Name || !a.point().delhi() || a.Anchor == "" {
				return nil, errors.New("review changed anchor " + s.Code)
			}
			p.Lat, p.Lon, p.Anchor, p.Ref, p.Quality = a.Lat, a.Lon, a.Anchor, a.Ref, "area"
		}
		geo[s.Code] = p
	}
	return geo, nil
}

func (a *server) geography(ctx context.Context) (*Shift, error) {
	doc, err := a.db.load(ctx, geoKey)
	if !errors.Is(err, missing) {
		return doc, err
	}
	geo, err := seedGeo(a.hosted)
	if err != nil {
		return nil, err
	}
	doc = &Shift{Geo: geo}
	if err = a.db.save(ctx, geoKey, doc); errors.Is(err, stale) {
		return a.db.load(ctx, geoKey)
	}
	return doc, err
}

func source(ctx context.Context) (*report, error) {
	var b []byte
	var err error
	if fn := os.Getenv("OCCUPANCY_FUNCTION"); fn != "" {
		cfg, e := config.LoadDefaultConfig(ctx)
		if e != nil {
			return nil, e
		}
		out, e := lambda.NewFromConfig(cfg).Invoke(ctx, &lambda.InvokeInput{FunctionName: &fn, Payload: []byte("{}")})
		if e != nil {
			return nil, e
		}
		if out.FunctionError != nil {
			return nil, errors.New("DUSIB parser failed")
		}
		b = out.Payload
	} else {
		cmd := exec.CommandContext(ctx, "python3", "-c", `import json,import_directory;print(json.dumps(import_directory.handler({},None)))`)
		cmd.Dir = "../data"
		b, err = cmd.Output()
		if err != nil {
			return nil, err
		}
	}
	var current report
	err = json.Unmarshal(b, &current)
	return &current, err
}

func (a *server) importFeed(ctx context.Context, previous *report) (*report, error) {
	fetch := a.fetchReport
	if fetch == nil {
		fetch = source
	}
	current, err := fetch(ctx)
	if err != nil {
		return nil, err
	}
	if current == nil || len(current.Sites) != 383 || (current.Period != "night" && current.Period != "day") {
		return nil, errors.New("incomplete report")
	}
	date, err := time.Parse(time.DateOnly, current.Date)
	if err != nil || date.Unix() > a.now()+19800 || previous != nil && current.Date+current.Period < previous.Date+previous.Period {
		return nil, errors.New("invalid or regressing report date")
	}
	doc, err := a.geography(ctx)
	if err != nil {
		return nil, err
	}
	seen := map[string]bool{}
	if len(current.Dates) > 7 {
		return nil, errors.New("unexpected history length")
	}
	for i, d := range current.Dates {
		if _, err := time.Parse(time.DateOnly, d); err != nil || d > current.Date || i > 0 && d <= current.Dates[i-1] {
			return nil, errors.New("invalid history dates")
		}
	}
	observed := false
	for i := range current.Sites {
		s := &current.Sites[i]
		if len(s.Nights) != len(current.Dates) {
			return nil, errors.New("incomplete night history")
		}
		for _, n := range s.Nights {
			if n != nil && *n < 0 {
				return nil, errors.New("invalid night count")
			}
		}
		if s.Code == "" || s.Name == "" || seen[s.Code] || s.Capacity != nil && *s.Capacity <= 0 || s.Occupied != nil && *s.Occupied < 0 {
			return nil, errors.New("invalid observation")
		}
		seen[s.Code] = true
		observed = observed || s.Occupied != nil
		if p := doc.Geo[s.Code]; p.Name == s.Name {
			s.profile = p
		} else {
			s.profile = profile{Name: s.Name, Quality: "review"}
		}
		s.Free = s.available(0)
	}
	if !observed {
		return nil, errors.New("empty period")
	}
	current.Retrieved = a.now()
	return current, nil
}

// Join a refresh already in progress. Keep the last good snapshot available
// if the lease holder crashes or the upstream request fails.
func (a *server) latest(ctx context.Context) (*report, error) {
	ctx, cancel := context.WithTimeout(ctx, 11*time.Second)
	defer cancel()
	for {
		doc, err := a.db.load(ctx, feedKey)
		if errors.Is(err, missing) {
			doc = &Shift{Feed: &feedCache{}}
		} else if err != nil {
			return nil, err
		}
		cache := doc.Feed
		now := a.now()
		if cache.Next > now {
			if !cache.Refreshing {
				if cache.Last != nil {
					cache.Last.Stale = now-cache.Last.Retrieved >= 60
					return cache.Last, nil
				}
				return nil, errors.New("DUSIB unavailable")
			}
			if deadline, ok := ctx.Deadline(); ok && time.Until(deadline) < time.Second && cache.Last != nil {
				cache.Last.Stale = true
				return cache.Last, nil
			}
			select {
			case <-ctx.Done():
				return nil, ctx.Err()
			case <-time.After(200 * time.Millisecond):
				continue
			}
		}
		cache.Next = now + 15
		cache.Refreshing = true
		if err = a.db.save(ctx, feedKey, doc); errors.Is(err, stale) {
			continue
		} else if err != nil {
			return nil, err
		}
		// Once the lease is ours, a tab closing must not abort the shared
		// refresh or leave other readers waiting on an abandoned lease.
		deadline, _ := ctx.Deadline()
		lease, release := context.WithDeadline(context.WithoutCancel(ctx), deadline)
		work, stop := context.WithTimeout(lease, 8*time.Second)
		current, fetchErr := a.importFeed(work, cache.Last)
		stop()
		cache.Next = a.now() + 60
		cache.Refreshing = false
		if fetchErr == nil {
			cache.Last = current
		} else {
			log.Printf("DUSIB refresh: %v", fetchErr)
		}
		err = a.db.save(lease, feedKey, doc)
		release()
		if errors.Is(err, stale) {
			continue
		} else if err != nil {
			return nil, err
		}
		if cache.Last == nil {
			return nil, fetchErr
		}
		cache.Last.Stale = fetchErr != nil
		return cache.Last, nil
	}
}
func (a *server) shelters(w http.ResponseWriter, r *http.Request) {
	data, err := a.planningReport(r.Context())
	if err != nil {
		fail(w, 503, "No DUSIB snapshot available yet. Retry in a minute.")
		return
	}
	reply(w, 200, data)
}
