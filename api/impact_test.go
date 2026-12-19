package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func TestNightConservation(t *testing.T) {
	points, err := directoryLocations(false)
	if err != nil || len(points) != 172 {
		t.Fatal(len(points), err)
	}
	for _, area := range []string{"city", "NS128", "demo"} {
		cfg := scenario{Area: area, Groups: 1000, Capacity: 25, Access: 35, Seed: 42, Closed: "NS128"}
		if area == "demo" {
			points = demoLocations(seed(start).Sites)
			cfg.Closed = "B"
		}
		n, err := simulate(t.Context(), cfg, points)
		if err != nil || len(n.Rows) != cfg.Groups || n.Sites[cfg.Closed].Capacity != 0 {
			t.Fatal(area, err)
		}
		if _, ok := n.Sites[cfg.Closed]; !ok || (area == "city" && len(n.Sites) != 172) || (area != "city" && len(n.Sites) != 10) {
			t.Fatal(area, len(n.Sites))
		}
		for _, baseline := range []bool{true, false} {
			used := map[string]int{}
			total, matched := 0, 0
			for i, row := range n.Rows {
				total += row.Size
				if row.Hour != i/100 || row.Size < 1 || row.Size > 9 {
					t.Fatal(i, row)
				}
				m := row.Joint
				if baseline {
					m = row.Nearest
				}
				if m.Site == nil {
					if m.Reason == "" {
						t.Fatal("missing explanation")
					}
					continue
				}
				id := *m.Site
				site := n.Sites[id]
				used[id] += row.Size
				matched += row.Size
				if used[id] > site.Capacity || row.Access && !site.Access || row.Family && !site.Family ||
					m.Metres != row.metres(site.location) || m.Advice != nil {
					t.Fatal(area, baseline, i, id, row, site)
				}
			}
			t.Log(area, "nearest", baseline, "demand", total, "matched", matched)
		}
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err := simulate(ctx, scenario{Area: "demo", Groups: 20}, points); !errors.Is(err, context.Canceled) {
		t.Fatal(err)
	}
}

func TestImpactIsolation(t *testing.T) {
	t.Setenv("PANAAH_ADVICE", "preview")
	s := seed(start)
	a := &server{db: snapshotStore{s}, now: func() int64 { return start }}
	h := a.handler()
	id, auth := randomID(), token(s, "volunteer")
	body := `{"area":"city","groups":417,"capacity":12,"access":40,"seed":19}`
	call := func(who, input string, status int) []byte {
		t.Helper()
		r := callPlanner(h, id, who, "impact", input, "")
		if r.Code != status || strings.Contains(r.Body.String(), s.Secret) {
			t.Fatal(r.Code, status)
		}
		return r.Body.Bytes()
	}
	before, _ := json.Marshal(s)
	first := call(auth, body, 200)
	after, _ := json.Marshal(s)
	if !bytes.Equal(before, after) || !bytes.Equal(first, call(auth, body, 200)) {
		t.Fatal("non-reproducible run or shift mutation")
	}
	var n, reduced night
	if json.Unmarshal(first, &n) != nil || len(n.Rows) != 417 {
		t.Fatal("missing arrivals")
	}
	if json.Unmarshal(call(auth, strings.Replace(body, ":12", ":1", 1), 200), &reduced) != nil {
		t.Fatal("capacity experiment")
	}
	for i, row := range n.Rows {
		if row.Need != reduced.Rows[i].Need || row.location != reduced.Rows[i].location || row.Hour != reduced.Rows[i].Hour {
			t.Fatal("capacity changed the arrivals")
		}
	}
	call("", body, 401)
	call(token(s, "B"), body, 403)
	call(auth, body+"{}", 400)
	call(auth, strings.Replace(body, "city", "NS254", 1), 422)
	call(auth, strings.Replace(body, "417", "1001", 1), 422)
	call(auth, strings.Replace(body, "capacity", "free", 1), 400)
	call(auth, strings.Replace(body, "40", "101", 1), 422)
	t.Setenv("PANAAH_ADVICE", "off")
	h = a.handler()
	call(auth, body, 404)
}
