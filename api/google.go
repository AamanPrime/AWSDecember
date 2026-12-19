package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

// Persist reviewed Google place IDs for Maps links only. Never overlay
// Google geocoder content on the OpenStreetMap layer.
func (a *server) geocode(ctx context.Context, codes []string) error {
	key := os.Getenv("GOOGLE_MAPS_API_KEY")
	if key == "" || len(codes) == 0 {
		return errors.New("set GOOGLE_MAPS_API_KEY and specify NS codes to review")
	}
	doc, err := a.geography(ctx)
	if err != nil {
		return err
	}
	for _, code := range codes {
		p, ok := doc.Geo[code]
		if !ok {
			return errors.New("unknown code: " + code)
		}
		if p.located() || p.Place != "" {
			continue
		}
		query := url.Values{"address": {p.Name + ", Delhi, India"}, "components": {"country:IN"}, "key": {key}}
		res, e := (&http.Client{Timeout: 8 * time.Second}).Get("https://maps.googleapis.com/maps/api/geocode/json?" + query.Encode())
		if e != nil {
			return errors.New("Google geocoding request failed")
		}
		var data struct {
			Status  string
			Results []struct {
				Place    string `json:"place_id"`
				Address  string `json:"formatted_address"`
				Partial  bool   `json:"partial_match"`
				Geometry struct {
					Location struct{ Lat, Lng float64 }
					Kind     string `json:"location_type"`
				}
			}
		}
		e = json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&data)
		res.Body.Close()
		if e != nil || data.Status != "OK" && data.Status != "ZERO_RESULTS" {
			return errors.New("geocoder unavailable: " + data.Status)
		}
		if len(data.Results) != 1 {
			fmt.Println(code, "ambiguous or missing")
			continue
		}
		hit := data.Results[0]
		pt := location{hit.Geometry.Location.Lat, hit.Geometry.Location.Lng}
		if hit.Partial || hit.Place == "" || !pt.delhi() || hit.Geometry.Kind != "ROOFTOP" || !strings.Contains(hit.Address, "Delhi") || p.point().delhi() && pt.metres(p.point()) > 1500 {
			fmt.Println(code, "requires independent verification")
			continue
		}
		fmt.Printf("NS %s · %s\nGoogle Maps: %s (%f, %f)\nType the NS code to approve this destination, or skip: ", code, p.Name, hit.Address, pt.Lat, pt.Lon)
		var approval string
		if _, err = fmt.Scanln(&approval); err != nil {
			return err
		}
		if approval != code {
			continue
		}
		p.Place = hit.Place
		doc.Geo[code] = p
		if err = a.db.save(ctx, geoKey, doc); err != nil {
			return err
		}
	}
	return nil
}

func (a *server) route(w http.ResponseWriter, r *http.Request) {
	key := os.Getenv("GOOGLE_MAPS_API_KEY")
	if key == "" {
		fail(w, 503, "Road estimates unavailable. Open Google Maps for directions.")
		return
	}
	id, auth := a.credentials(r)
	if !strings.HasPrefix(id, "team:") {
		fail(w, 403, "Sign in as a team volunteer for road estimates.")
		return
	}
	s, err := a.db.load(r.Context(), id)
	if err != nil {
		unavailable(w, err)
		return
	}
	if role, _, ok := s.identity(auth, a.now()); !ok || role != "volunteer" {
		fail(w, 403, "Volunteer access required.")
		return
	}
	var in struct {
		location
		Code string `json:"code"`
	}
	if !inputJSON(w, r, &in) {
		return
	}
	doc, err := a.geography(r.Context())
	if err != nil {
		unavailable(w, err)
		return
	}
	p := doc.Geo[in.Code]
	if !in.delhi() || !p.located() {
		fail(w, 422, "Choose a Delhi origin and a reported location.")
		return
	}
	waypoint := func(pt location) any {
		return map[string]any{"location": map[string]any{"latLng": map[string]float64{"latitude": pt.Lat, "longitude": pt.Lon}}}
	}
	body, _ := json.Marshal(map[string]any{"origin": waypoint(in.location), "destination": waypoint(p.point()), "travelMode": "DRIVE"})
	req, _ := http.NewRequestWithContext(r.Context(), "POST", "https://routes.googleapis.com/directions/v2:computeRoutes", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Goog-Api-Key", key)
	req.Header.Set("X-Goog-FieldMask", "routes.duration,routes.distanceMeters")
	res, err := (&http.Client{Timeout: 5 * time.Second}).Do(req)
	if err == nil {
		defer res.Body.Close()
		var result struct {
			Routes []struct {
				Duration string `json:"duration"`
				Metres   int    `json:"distanceMeters"`
			}
		}
		if res.StatusCode == 200 && json.NewDecoder(io.LimitReader(res.Body, 65536)).Decode(&result) == nil && len(result.Routes) > 0 {
			reply(w, 200, result.Routes[0])
			return
		}
	}
	fail(w, 503, "Road estimate unavailable. Open Google Maps for directions.")
}
