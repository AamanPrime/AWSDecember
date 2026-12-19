package main

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestFeedLeaseFallbackAndGeography(t *testing.T) {
	db := indexedTable(t)
	now := int64(1800000000)
	var calls atomic.Int32
	a := server{db: db, now: func() int64 { return now }, fetchReport: func(ctx context.Context) (*report, error) {
		if calls.Add(1) > 1 {
			return nil, errors.New("offline")
		}
		time.Sleep(40 * time.Millisecond)
		geo, e := seedGeo(false)
		if e != nil {
			return nil, e
		}
		data := &report{Date: "2026-12-18", Period: "night"}
		capacity, used := 10, 0
		for code, p := range geo {
			data.Sites = append(data.Sites, shelter{profile: profile{Name: p.Name}, Code: code, Capacity: &capacity, Occupied: &used})
		}
		return data, nil
	}}
	var wg sync.WaitGroup
	for range 8 {
		wg.Go(func() {
			r, err := a.latest(t.Context())
			if err != nil || r.Stale || len(r.Sites) != 383 {
				t.Errorf("failed cold read: %v", err)
			}
		})
	}
	wg.Wait()
	doc, err := db.load(t.Context(), geoKey)
	if err != nil || len(doc.Geo) != 383 {
		t.Fatal(err)
	}
	exact, areas := 0, 0
	for _, p := range doc.Geo {
		if p.located() {
			exact++
		} else if p.Quality == "area" && p.Anchor != "" && p.point().delhi() {
			areas++
		}
	}
	if exact != 172 || areas != 211 {
		t.Fatal(exact, areas)
	}
	now += 59
	r, e := a.latest(t.Context())
	if e != nil || r.Stale || calls.Load() != 1 {
		t.Fatal(e, calls.Load())
	}
	now++
	for range 2 {
		r, e = a.latest(t.Context())
		if e != nil || !r.Stale || r.Retrieved != now-60 || calls.Load() != 2 {
			t.Fatal(e, calls.Load())
		}
	}
}

func TestFieldAllocation(t *testing.T) {
	cap, used := 11, 12
	s := shelter{Code: "004", profile: profile{Lat: 28.62, Lon: 77.2, Purpose: "General", Quality: "reported"}}
	if s.available(0) != nil {
		t.Fatal("unknown capacity")
	}
	s.Capacity = &cap
	if *s.available(0) != 2 || *s.available(25) != 4 {
		t.Fatal("missing occupancy")
	}
	s.Occupied = &used
	if *s.available(0) != 0 || *s.available(25) != 1 {
		t.Fatal("overflow")
	}
	used = 7
	g := party{location: location{28.62, 77.21}, Size: 3, Purpose: "General"}
	area := s
	area.Quality = "area"
	area.Code = "701"
	group := allocation{Groups: []party{g, g}}
	data := report{Sites: []shelter{s, area}}
	plan, e := group.plan(t.Context(), &data)
	if e != nil || plan.Joint.People != 3 {
		t.Fatal(e, plan)
	}
	group.Extra = 25
	plan, e = group.plan(t.Context(), &data)
	if e != nil || plan.Joint.People != 6 {
		t.Fatal(e, plan)
	}
	group.Groups[0].Access = true
	group.Groups[1].Purpose = "Women"
	plan, e = group.plan(t.Context(), &data)
	if e != nil || plan.Joint.People != 0 {
		t.Fatal(e, plan)
	}
}

func TestJourneyIdentityAndRetry(t *testing.T) {
	n := 4
	site := shelter{Code: "007", Free: &n, profile: profile{Quality: "reported", Lat: 28.62, Lon: 77.2, Purpose: "General"}}
	var s Shift
	cmd := journeyCommand{ID: "one", Code: "007", State: "planned", Size: 3, Purpose: "General"}
	for range 2 {
		if p := s.record("a", cmd, 1, &site); p != nil {
			t.Fatal(p)
		}
	}
	if len(s.Journeys) != 1 {
		t.Fatal("duplicate")
	}
	cmd.State = "admitted"
	if s.record("a", cmd, 2, nil) == nil {
		t.Fatal("skipped steps")
	}
	cmd.State = "travelling"
	if s.record("b", cmd, 2, nil) == nil {
		t.Fatal("foreign access")
	}
	for _, state := range []string{"travelling", "arrived", "admitted"} {
		cmd.State = state
		if p := s.record("a", cmd, 3, nil); p != nil {
			t.Fatal(p)
		}
	}
	cmd.State = "cancelled"
	if s.record("a", cmd, 4, nil) == nil {
		t.Fatal("reopened final outcome")
	}
}
