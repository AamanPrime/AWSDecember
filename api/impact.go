package main

import (
	"cmp"
	"context"
	"encoding/json"
	"io"
	"math"
	"math/rand/v2"
	"net/http"
	"os"
	"slices"
	"time"
)

type location struct {
	Lat float64 `json:"lat"`
	Lon float64 `json:"lon"`
}

// CityMap places the 6×6 zoom-13 tile inset on a 2200-unit square.
func demoLocations(sites map[string]*Site) map[string]location {
	points := make(map[string]location, len(sites))
	for id, site := range sites {
		x := (5851 + 6*float64(site.X+390)/2200) / 8192
		y := (3414 + 6*float64(site.Y+590)/2200) / 8192
		points[id] = location{math.Atan(math.Sinh(math.Pi*(1-2*y))) * 180 / math.Pi, 360*x - 180}
	}
	return points
}

func (a location) metres(b location) int {
	const rad = math.Pi / 180
	x := math.Sin((a.Lat - b.Lat) * rad / 2)
	y := math.Sin((a.Lon - b.Lon) * rad / 2)
	return int(math.Ceil(12742000 * math.Asin(math.Sqrt(x*x+math.Cos(a.Lat*rad)*math.Cos(b.Lat*rad)*y*y))))
}

// Deliberately decode only the record identifier and geography.
func directoryLocations(hosted bool) (map[string]location, error) {
	path := "../web/public/directory.json"
	if hosted {
		path = "web/directory.json"
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var report struct {
		Sites []struct {
			Code string `json:"code"`
			location
		} `json:"sites"`
	}
	if err := json.Unmarshal(data, &report); err != nil {
		return nil, err
	}
	points := make(map[string]location)
	for _, s := range report.Sites {
		if s.Lat > 28 && s.Lat < 29 && s.Lon > 76 && s.Lon < 78 {
			points["NS"+s.Code] = s.location
		}
	}
	return points, nil
}

type scenario struct {
	Area     string `json:"area"` // city, demo, or a mapped NS identifier
	Groups   int    `json:"groups"`
	Capacity int    `json:"capacity"`
	Access   int    `json:"access"`
	Seed     int    `json:"seed"`
	Closed   string `json:"closed"`
}

type nightSite struct {
	location
	Capacity int  `json:"capacity"`
	Family   bool `json:"family"`
	Access   bool `json:"access"`
}

type nightGroup struct {
	Need
	location
	Hour    int       `json:"hour"`
	Nearest placement `json:"nearest"`
	Joint   placement `json:"joint"`
}

type night struct {
	Scenario scenario             `json:"scenario"`
	Sites    map[string]nightSite `json:"sites"`
	Rows     []nightGroup         `json:"rows"`
}

func nearby(points map[string]location, ids []string, anchor string) []string {
	if len(ids) <= maxSites {
		return ids
	}
	order := slices.Clone(ids)
	dist := make(map[string]int, len(ids))
	for _, id := range ids {
		dist[id] = points[anchor].metres(points[id])
	}
	dist[anchor] = -1 // Keep the selected pin even when coordinates coincide.
	slices.SortStableFunc(order, func(a, b string) int { return cmp.Compare(dist[a], dist[b]) })
	return order[:maxSites]
}

func simulate(ctx context.Context, cfg scenario, points map[string]location) (*night, error) {
	ids := make([]string, 0, len(points))
	for id := range points {
		ids = append(ids, id)
	}
	slices.Sort(ids)
	if cfg.Area != "city" && cfg.Area != "demo" {
		ids = nearby(points, ids, cfg.Area)
	}
	out := &night{Scenario: cfg, Sites: make(map[string]nightSite)}
	nearest, joint := map[string]int{}, map[string]int{}
	for _, id := range ids {
		// Per-site traits stay fixed when changing the size of the study area.
		var key uint64
		for _, c := range id {
			key = 131*key + uint64(c)
		}
		rng := rand.New(rand.NewPCG(uint64(cfg.Seed), key))
		capacity := cfg.Capacity
		if id == cfg.Closed {
			capacity = 0
		}
		out.Sites[id] = nightSite{points[id], capacity, rng.IntN(100) < 75, rng.IntN(100) < 60}
		nearest[id], joint[id] = capacity, capacity
	}
	rng := rand.New(rand.NewPCG(uint64(cfg.Seed), 0))
	for hour := 0; hour < 10; hour++ {
		end := (hour + 1) * cfg.Groups / 10
		for len(out.Rows) < end {
			if err := ctx.Err(); err != nil {
				return nil, err
			}
			anchor := ids[rng.IntN(len(ids))]
			shortlist := nearby(points, ids, anchor)
			size := min(maxGroups, end-len(out.Rows))
			rows := make([]nightGroup, size)
			needs := make([]Need, size)
			for i := range rows {
				needs[i] = Need{anchor, 1 + rng.IntN(9), rng.IntN(100) < 65, rng.IntN(100) < cfg.Access}
				origin := points[anchor]
				origin.Lat += (rng.Float64() - .5) * .036
				origin.Lon += (rng.Float64() - .5) * .041
				rows[i] = nightGroup{Need: needs[i], location: origin, Hour: hour}
			}
			// The alternatives see identical arrivals, but spend separate inventories.
			for _, baseline := range []bool{true, false} {
				stock := joint
				if baseline {
					stock = nearest
				}
				s := &Shift{Sites: make(map[string]*Site)}
				for _, id := range shortlist {
					site := out.Sites[id]
					s.Sites[id] = &Site{ID: id, Family: site.Family, Access: site.Access, Free: stock[id], Checked: 1}
				}
				p, issue := buildProblem(s, needs, 1, func(i int, site *Site) int {
					return rows[i].metres(points[site.ID])
				})
				if issue != nil {
					return nil, errPlan
				}
				var plan score
				if baseline {
					plan = p.greedy(false)
				} else {
					best, complete := p.exact(func() bool { return ctx.Err() != nil })
					if !complete {
						return nil, ctx.Err()
					}
					plan = best
				}
				if !p.valid(plan) {
					return nil, errPlan
				}
				for i := range rows {
					match := p.placement(plan, i, optimal)
					if match.Site != nil {
						stock[*match.Site] -= needs[i].Size
					}
					if baseline {
						rows[i].Nearest = match
					} else {
						rows[i].Joint = match
					}
				}
			}
			out.Rows = append(out.Rows, rows...)
		}
	}
	return out, nil
}

func (a *server) impact(w http.ResponseWriter, r *http.Request) {
	if a.mode == "off" {
		fail(w, 404, "Group planning is disabled.")
		return
	}
	key, auth := a.credentials(r)
	if key == "" || auth == "" {
		fail(w, 401, "Start a demo shift.")
		return
	}
	var cfg scenario
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024))
	dec.DisallowUnknownFields()
	if dec.Decode(&cfg) != nil || dec.Decode(&struct{}{}) != io.EOF {
		fail(w, 400, "Invalid simulation settings.")
		return
	}
	if cfg.Groups < 10 || cfg.Groups > 1000 || cfg.Capacity < 1 || cfg.Capacity > 100 ||
		cfg.Seed < 1 || cfg.Seed > 999999 || cfg.Access < 0 || cfg.Access > 100 {
		fail(w, 422, "Choose 10–1,000 groups, 1–100 places per site, 0–100% access needs and a seed from 1–999999.")
		return
	}
	shift, _, _ := a.planningShift(w, r, key, auth)
	if shift == nil {
		return
	}
	points := demoLocations(shift.Sites)
	if cfg.Area != "demo" {
		var err error
		points, err = directoryLocations(a.hosted)
		if err != nil || len(points) == 0 {
			fail(w, 503, "Delhi geography unavailable. Try the demo locations.")
			return
		}
		if _, ok := points[cfg.Area]; !ok && cfg.Area != "city" {
			fail(w, 422, "Choose a mapped location.")
			return
		}
	}
	if _, ok := points[cfg.Closed]; cfg.Closed != "" && (!ok || (cfg.Area != "city" && cfg.Area != "demo" && cfg.Closed != cfg.Area)) {
		fail(w, 422, "Choose a closure in the study area.")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 6*time.Second)
	defer cancel()
	result, err := simulate(ctx, cfg, points)
	if err != nil {
		fail(w, 503, "Could not finish the night. Try fewer groups.")
		return
	}
	reply(w, 200, result)
}
