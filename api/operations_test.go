package main

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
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

func TestRefreshSurvivesTabClose(t *testing.T) {
	db := indexedTable(t)
	ctx, closeTab := context.WithCancel(t.Context())
	defer closeTab()
	a := server{db: db, now: clock, fetchReport: func(work context.Context) (*report, error) {
		closeTab()
		if work.Err() != nil {
			t.Fatal("shared refresh cancelled by tab")
		}
		return nil, errors.New("upstream unavailable")
	}}
	_, _ = a.latest(ctx)
	doc, err := db.load(t.Context(), feedKey)
	if err != nil || doc.Feed.Refreshing {
		t.Fatal("refresh lease abandoned", err)
	}
}

func TestWarmReaderWaitsForSharedRefresh(t *testing.T) {
	db := indexedTable(t)
	now := int64(1800000000)
	doc := &Shift{Feed: &feedCache{Refreshing: true, Next: now + 15, Last: &report{Retrieved: now - 90}}}
	if err := db.save(t.Context(), feedKey, doc); err != nil {
		t.Fatal(err)
	}
	a := server{db: db, now: func() int64 { return now }}
	done := make(chan error, 1)
	go func() {
		time.Sleep(60 * time.Millisecond)
		doc.Feed = &feedCache{Next: now + 60, Last: &report{Retrieved: now}}
		done <- db.save(t.Context(), feedKey, doc)
	}()
	data, err := a.latest(t.Context())
	if e := <-done; e != nil {
		t.Fatal(e)
	}
	if err != nil || data.Stale || data.Retrieved != now {
		t.Fatal(data, err)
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

func TestGuestCannotAccessJourneys(t *testing.T) {
	a := server{}
	for _, method := range []string{"GET", "POST"} {
		r := httptest.NewRequest(method, "/api/v1/journeys", nil)
		r.AddCookie(&http.Cookie{Name: "field", Value: randomID()})
		r.Header.Set("Authorization", "Bearer "+token(&Shift{Secret: randomID()}, "volunteer"))
		if key, _ := a.credentials(r); key == "" {
			t.Fatal("expected a guest credential")
		}
		w := httptest.NewRecorder()
		a.journeys(w, r)
		if w.Code != http.StatusUnauthorized {
			t.Fatalf("guest %s got %d", method, w.Code)
		}
	}
}

func TestReviewedArrival(t *testing.T) {
	n := 4
	site := shelter{Code: "001", Free: &n, profile: profile{Quality: "reported", Lat: 28.62, Lon: 77.2, Purpose: "Drug addicts"}}
	var s Shift
	cmd := journeyCommand{ID: "review", Code: site.Code, State: "planned", Size: 4, Purpose: "General"}
	if s.record("a", cmd, 1, &site) == nil {
		t.Fatal("accepted a different group type")
	}
	cmd.Purpose, cmd.Size = site.Purpose, 5
	if s.record("a", cmd, 1, &site) == nil {
		t.Fatal("accepted an oversized group")
	}
	cmd.Size = 4
	if issue := s.record("a", cmd, 1, &site); issue != nil || len(s.Journeys) != 1 {
		t.Fatal("expected one matching arrival", issue)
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

func TestReportedBeforeAssumed(t *testing.T) {
	n, used := 20, 10
	near := shelter{Code: "001", Capacity: &n, profile: profile{Lat: 28.61, Lon: 77.2, Quality: "reported", Purpose: "General"}}
	far := near
	far.Code = "002"
	far.Lat += 0.03
	far.Occupied = &used
	req := allocation{Groups: []party{{location: near.point(), Size: 4, Purpose: "General"}}}
	data := report{Sites: []shelter{near, far}}
	plan, err := req.plan(t.Context(), &data)
	if err != nil || *plan.Rows[0].Joint.Site != "002" || *plan.Rows[0].Nearest.Site != "001" {
		t.Fatal(plan, err)
	}
	data.Sites[1].Incoming = 7
	plan, err = req.plan(t.Context(), &data)
	if err != nil || *plan.Rows[0].Joint.Site != "001" {
		t.Fatal(plan, err)
	}
}

func TestSharedIncoming(t *testing.T) {
	db := indexedTable(t)
	now := int64(1800000000)
	a := server{db: db, now: func() int64 { return now }}
	n := 4
	site := shelter{Code: "002", Free: &n, profile: profile{Quality: "reported", Purpose: "General", Lat: 28.61, Lon: 77.2}}
	cmd := journeyCommand{ID: "same", State: "planned", Code: "002", Size: 3, Purpose: "General"}
	var wg sync.WaitGroup
	winners := make(chan string, 2)
	for _, key := range []string{"team:a", "team:b"} {
		s := &Shift{Team: &Team{Members: map[string]*member{"user": {Role: "volunteer", Status: "active", Expires: now + 10000, SessionHash: fingerprint("secret")}}}}
		if err := db.save(t.Context(), key, s); err != nil {
			t.Fatal(err)
		}
		wg.Go(func() {
			_, _, issue, err := a.coordinate(t.Context(), key, "user.secret", cmd, &site)
			if err != nil {
				t.Error(err)
			} else if issue == nil {
				winners <- key
			}
		})
	}
	wg.Wait()
	if len(winners) != 1 {
		t.Fatal("expected one winner", len(winners))
	}
	winner := <-winners
	for _, state := range []string{"planned", "travelling", "arrived", "admitted"} {
		cmd.State = state
		_, _, issue, err := a.coordinate(t.Context(), winner, "user.secret", cmd, &site)
		if err != nil || issue != nil {
			t.Fatal(err, issue)
		}
		d, err := a.demand(t.Context())
		if err != nil || (state == "admitted") != (len(d.Demand) == 0) {
			t.Fatal(d, err)
		}
	}
	cmd.ID = "next"
	cmd.State = "planned"
	if _, _, p, e := a.coordinate(t.Context(), winner, "user.secret", cmd, &site); p != nil || e != nil {
		t.Fatal(p, e)
	}
	now += 7200
	if d, e := a.demand(t.Context()); e != nil || len(d.Demand) != 0 {
		t.Fatal(d, e)
	}
}
