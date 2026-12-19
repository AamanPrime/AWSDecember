package main

import (
	"bytes"
	"context"
	"encoding/json"
	"math"
	"math/rand"
	"slices"
	"strings"
	"testing"
	"time"
)

var exampleGroups = []Need{{"ina", 3, true, true}, {"aiims", 8, true, true}, {"aiims", 9, true, true}}

func fixture(t testing.TB, s *Shift, needs []Need) *planningProblem {
	t.Helper()
	p, issue := newProblem(s, needs, start)
	if issue != nil {
		t.Fatal(issue)
	}
	return p
}

func destinations(p *planningProblem, plan score) string {
	var ids strings.Builder
	for i := range p.groups {
		if j := p.siteIndex(plan, i); j < len(p.sites) {
			ids.WriteString(p.sites[j].ID)
		} else {
			ids.WriteByte('-')
		}
	}
	return ids.String()
}

func TestPlanExamples(t *testing.T) {
	check := func(s *Shift, needs []Need, nearest, fewest, joint string, people int) {
		t.Helper()
		before, _ := json.Marshal(s)
		p := fixture(t, s, needs)
		result, err := p.solve(t.Context(), time.Second)
		after, _ := json.Marshal(s)
		if err != nil || !bytes.Equal(before, after) || result.status != optimal ||
			destinations(p, result.nearest) != nearest || destinations(p, result.fewest) != fewest ||
			destinations(p, result.joint) != joint || result.joint.people != people {
			t.Fatalf("nearest %s, fewest %s, joint %s: %+v, %v", destinations(p, result.nearest), destinations(p, result.fewest), destinations(p, result.joint), result, err)
		}
	}
	s := seed(start)
	check(s, exampleGroups, "EJ-", "JEJ", "JEJ", 20)
	s.Sites["J"].Free = 9
	check(s, exampleGroups, "EJ-", "BEJ", "BEJ", 20)
	s.Sites["B"].Free = 2
	check(s, exampleGroups, "EJ-", "CEJ", "CEJ", 20)

	s.Sites = map[string]*Site{}
	o := origins["stadium"]
	for j, id := range []string{"A", "B", "C"} {
		s.Sites[id] = &Site{ID: id, Point: Point{X: o.X + 100*(j+1), Y: o.Y}, Free: 3, Checked: start, Family: true, Access: j == 0}
	}
	flexible, pair := family, family
	flexible.Access = false
	pair.Access = false
	pair.Size = 2
	s.Sites["C"].Free = 0
	check(s, []Need{flexible, family}, "A-", "BA", "BA", 6)
	check(s, []Need{family, flexible}, "AB", "AB", "AB", 6)
	s.Sites["A"].Free, s.Sites["C"].Free = 4, 2
	check(s, []Need{flexible, pair, pair, pair}, "ABC-", "ABC-", "BAAC", 9)
	s.Sites["A"].Free, s.Sites["C"].Free = 0, 0
	check(s, []Need{pair, flexible}, "B-", "B-", "-B", 3)
	s.Sites["B"].Free = 4
	four := flexible
	four.Size = 4
	check(s, []Need{four, pair, pair}, "B--", "B--", "-BB", 4)
}

func TestPlanPreservesHoldForLateRequest(t *testing.T) {
	s := seed(start)
	s.Sites = map[string]*Site{"A": s.Sites["A"], "B": s.Sites["B"]}
	flexible := family
	flexible.Access = false
	id, issue := s.apply("volunteer", Command{Action: "ask", Need: flexible, Site: "B"}, start)
	if issue != nil {
		t.Fatal(issue)
	}
	if _, issue := s.apply("B", Command{Action: "accept", ID: id, Version: s.Cases[id].Version}, start); issue != nil {
		t.Fatal(issue)
	}
	before, _ := json.Marshal(s)
	p := fixture(t, s, []Need{family})
	r, err := p.solve(t.Context(), time.Second)
	after, _ := json.Marshal(s)
	if err != nil || r.status != optimal || p.placement(r.joint, 0, r.status).Reason != "NO_ELIGIBLE_SITE" ||
		p.edges[0][0].reason != "ACCESS_UNVERIFIED" || p.edges[0][1].reason != "TOO_SMALL" ||
		!bytes.Equal(before, after) || s.Sites["B"].Held != flexible.Size || s.Cases[id].State != "HELD" {
		t.Fatalf("late group should remain unassigned with earlier hold intact: %+v, %v", r, err)
	}
}

func TestPlanBoundaries(t *testing.T) {
	s := seed(start)
	for _, g := range [][]Need{nil, make([]Need, 11), {{"unknown", 1, false, false}}, {{"ina", 21, true, true}}} {
		if _, err := newProblem(s, g, start); err == nil {
			t.Fatal("accepted invalid groups", g)
		}
	}
	s.Sites["Z"] = &Site{ID: "Z"}
	if _, err := newProblem(s, []Need{family}, start); err == nil {
		t.Fatal("accepted excess sites")
	}
	b := s.Sites["B"]
	s.Sites = map[string]*Site{"B": b}
	check := func(want string) {
		t.Helper()
		p := fixture(t, s, []Need{family})
		if got := p.edges[0][0].reason; got != want {
			t.Fatalf("got %q, want %q", got, want)
		}
	}
	b.Checked = start - 899
	check("")
	b.Checked--
	check("STALE_CHECK")
	b.Checked = start + 1
	check("STALE_CHECK")
	b.Checked = start
	b.Access = false
	check("ACCESS_UNVERIFIED")
	b.Access, b.Family = true, false
	check("FAMILY_REQUIRED")
	b.Family = true
	b.Free = 2
	check("TOO_SMALL")
	b.Free = 3
	s.Cases["1"] = &Case{Need: family, Site: "B", State: "PENDING", Until: start + 1}
	check("PENDING_BUDGET")
	s.Cases["1"].State = "HELD"
	b.Held = 3
	check("")
	p := fixture(t, s, []Need{family})
	r, err := p.solve(t.Context(), 0)
	if err != nil || r.status != limited || r.joint.people != 3 {
		t.Fatal(r, err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, err = p.solve(ctx, time.Second); err != context.Canceled {
		t.Fatal(err)
	}
}

// Deliberately enumerate complete assignments (including a skip per draft)
// without using the solver's eligibility, packed scores or subset logic.
func oracle(s *Shift, needs []Need) string {
	type outcome struct {
		people, groups, metres int
		age                    int64
		ids                    string
	}
	best := outcome{people: -1}
	used := map[string]int{}
	var visit func(int, outcome)
	visit = func(i int, x outcome) {
		if i == len(needs) {
			a, b := []int64{int64(x.people), int64(x.groups), -int64(x.metres), -x.age}, []int64{int64(best.people), int64(best.groups), -int64(best.metres), -best.age}
			if c := slices.Compare(a, b); c > 0 || c == 0 && x.ids < best.ids {
				best = x
			}
			return
		}
		n := needs[i]
		o := origins[n.Origin]
		for id, site := range s.Sites {
			if n.Family && !site.Family || n.Access && !site.Access || site.Checked <= start-900 || site.Checked > start || used[id]+n.Size > site.Free {
				continue
			}
			dx, dy := o.X-site.X, o.Y-site.Y
			d := int(math.Ceil(1000 * math.Sqrt(float64(dx*dx+dy*dy)) / 85.4))
			used[id] += n.Size
			visit(i+1, outcome{x.people + n.Size, x.groups + 1, x.metres + d*n.Size, x.age + start - site.Checked, x.ids + id})
			used[id] -= n.Size
		}
		x.ids += "~"
		visit(i+1, x)
	}
	visit(0, outcome{})
	return strings.ReplaceAll(best.ids, "~", "-")
}

func synthetic(seedID int64, small bool) (*Shift, []Need) {
	s := seed(start)
	rng := rand.New(rand.NewSource(seedID))
	ids := "ABCDEFGHJK"
	count := 10
	if small {
		ids, count = "ABG", 5
	}
	for id := range s.Sites {
		if !strings.Contains(ids, id) {
			delete(s.Sites, id)
		}
	}
	for _, id := range ids {
		site := s.Sites[string(id)]
		site.Free, site.Checked = 1+rng.Intn(4), start
	}
	keys := []string{"aiims", "ina", "india", "market", "stadium", "station"}
	g := make([]Need, count)
	for i := range g {
		g[i] = Need{keys[rng.Intn(6)], 1 + rng.Intn(4), rng.Intn(2) == 0, rng.Intn(3) == 0}
	}
	return s, g
}

func TestPlanOracle(t *testing.T) {
	for id := int64(19); id <= 118; id++ {
		s, g := synthetic(id, true)
		if id > 38 {
			// Collapse distances to exercise freshness and ID tie breaks.
			for k, site := range s.Sites {
				site.Point = origins["ina"]
				site.Checked -= int64(k[0]) % 3
			}
		}
		p := fixture(t, s, g)
		want := oracle(s, g)
		for range 2 {
			result, err := p.solve(t.Context(), time.Second)
			if err != nil || result.status != optimal || destinations(p, result.joint) != want {
				t.Fatalf("seed %d: %s want %s: %v", id, destinations(p, result.joint), want, err)
			}
		}
	}
}

func TestPlanLatency(t *testing.T) {
	var durations []time.Duration
	var distances []int
	var capped, wins, ties, losses, vsFewest int
	type cohort struct {
		size   int
		access bool
	}
	type changes struct{ gained, lost int }
	exclusions := map[cohort]changes{}
	for id := int64(19); id <= 38; id++ {
		s, g := synthetic(id, false)
		p := fixture(t, s, g)
		if _, err := p.solve(t.Context(), time.Second); err != nil {
			t.Fatal(err)
		}
		for run := range 10 {
			begin := time.Now()
			r, err := p.solve(t.Context(), 100*time.Millisecond)
			durations = append(durations, time.Since(begin))
			if err != nil {
				t.Fatal(err)
			}
			if r.status == limited {
				capped++
			}
			if run == 0 {
				t.Logf("seed %d: nearest %s (%d people, %d groups), fewest %s (%d, %d), joint %s (%d, %d), %s", id, destinations(p, r.nearest), r.nearest.people, r.nearest.groups, destinations(p, r.fewest), r.fewest.people, r.fewest.groups, destinations(p, r.joint), r.joint.people, r.joint.groups, r.status)
				if r.joint.people > r.fewest.people {
					vsFewest++
				}
				for i, n := range g {
					a, b := p.siteIndex(r.nearest, i), p.siteIndex(r.joint, i)
					k := cohort{n.Size, n.Access}
					delta := exclusions[k]
					switch {
					case a < len(p.sites) && b < len(p.sites):
						distances = append(distances, p.edges[i][b].metres-p.edges[i][a].metres)
					case a < len(p.sites):
						delta.lost++
					case b < len(p.sites):
						delta.gained++
					}
					exclusions[k] = delta
					if b == len(p.sites) {
						t.Logf("seed %d: draft %d: %s", id, i+1, p.placement(r.joint, i, r.status).Reason)
					}
				}
				switch {
				case r.joint.people > r.nearest.people:
					wins++
				case r.joint.people == r.nearest.people:
					ties++
				default:
					losses++
				}
			}
		}
	}
	slices.Sort(durations)
	slices.Sort(distances)
	if n := len(distances); n > 0 {
		t.Logf("travel change across %d matched by both: median %.1fm, maximum %+dm", n, float64(distances[(n-1)/2]+distances[n/2])/2, distances[n-1])
	}
	t.Logf("more people than fewest-options first: %d/20; changes vs nearest by {size access}: %+v", vsFewest, exclusions)
	t.Logf("people proposed vs nearest: %d wins, %d ties, %d losses; %d solves, p95 %s, capped %d", wins, ties, losses, len(durations), durations[189], capped)
}

func BenchmarkPlan(b *testing.B) {
	for _, dense := range []bool{false, true} {
		s, g := synthetic(19, false)
		name := "seeded"
		if dense {
			name = "dense"
			for _, site := range s.Sites {
				site.Point, site.Family, site.Access, site.Free = origins["aiims"], true, true, 100
			}
		}
		p := fixture(b, s, g)
		b.Run(name, func(b *testing.B) {
			for b.Loop() {
				if result, err := p.solve(b.Context(), 100*time.Millisecond); err != nil || result.status != optimal {
					b.Fatalf("solve: %s, %v", result.status, err)
				}
			}
		})
	}
}
