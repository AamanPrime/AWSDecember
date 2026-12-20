package main

import (
	"context"
	"errors"
	"math"
	"math/bits"
	"slices"
	"time"
)

const (
	maxGroups = 10
	maxSites  = 10
	optimal   = "OPTIMAL"
	limited   = "FEASIBLE_LIMIT"
)

// Pending requests are demand, not holds. Budget for them only in suggestions.
// Free already excludes confirmed holds.
func (s *Shift) budget(site *Site, now int64) int {
	free := site.Free
	for _, c := range s.Cases {
		if c.State == "PENDING" && c.Site == site.ID && c.Until > now {
			free -= c.Size
		}
	}
	return max(0, free)
}

func exclusion(n Need, site *Site, budget int, now int64) string {
	switch {
	case site.Checked <= 0 || site.Checked > now || now-site.Checked >= freshness:
		return "STALE_CHECK"
	case n.Family && !site.Family:
		return "FAMILY_REQUIRED"
	case n.Access && !site.Access:
		return "ACCESS_UNVERIFIED"
	case n.Size > site.Free:
		return "TOO_SMALL"
	case n.Size > budget:
		return "PENDING_BUDGET"
	}
	return ""
}

// Compare whole plans in priority order. A distance saving can never outweigh
// a person. A 4-bit digit per group encodes its site (0 = unassigned).
type score struct {
	people, groups int
	personMetres   int64
	age            int64
	choices        uint64
	assumed        int
}

func (a score) better(b score) bool {
	switch {
	case a.people != b.people:
		return a.people > b.people
	case a.groups != b.groups:
		return a.groups > b.groups
	case a.assumed != b.assumed:
		return a.assumed < b.assumed
	case a.personMetres != b.personMetres:
		return a.personMetres < b.personMetres
	case a.age != b.age:
		return a.age < b.age
	default:
		return a.choices > b.choices
	}
}

func (a score) plus(b score) score {
	return score{a.people + b.people, a.groups + b.groups, a.personMetres + b.personMetres,
		a.age + b.age, a.choices | b.choices, a.assumed + b.assumed}
}

type option struct {
	metres int
	reason string
	gain   score
}

type planningProblem struct {
	groups []Need
	sites  []*Site
	free   [maxSites]int
	edges  [maxGroups][maxSites]option
}

func newProblem(s *Shift, groups []Need, now int64) (*planningProblem, *Problem) {
	for _, n := range groups {
		if _, ok := origins[n.Origin]; !ok {
			return nil, invalid("Choose a landmark and 1–20 people per group.")
		}
	}
	return buildProblem(s, groups, now, func(i int, site *Site) int {
		o := origins[groups[i].Origin]
		// Same reference map scale as web/src/model.ts. No travel-time inference.
		return int(math.Ceil(1000 * math.Hypot(float64(o.X-site.X), float64(o.Y-site.Y)) / 85.4))
	})
}

func buildProblem(s *Shift, groups []Need, now int64, metres func(int, *Site) int) (*planningProblem, *Problem) {
	if len(groups) == 0 || len(groups) > maxGroups || len(s.Sites) > maxSites {
		return nil, invalid("PLAN_LIMIT: choose 1–10 groups and up to 10 shelters.")
	}
	p := &planningProblem{groups: groups}
	ids := make([]string, 0, len(s.Sites))
	for id := range s.Sites {
		ids = append(ids, id)
	}
	slices.Sort(ids)
	for j, id := range ids {
		site := s.Sites[id]
		p.sites = append(p.sites, site)
		p.free[j] = s.budget(site, now)
	}
	for i, n := range groups {
		if n.Size < 1 || n.Size > 20 {
			return nil, invalid("Choose a landmark and 1–20 people per group.")
		}
		for j, site := range p.sites {
			e := &p.edges[i][j]
			if !s.Team.hasDesk(site.ID) {
				e.reason = "NO_CARETAKER"
				continue
			}
			if e.reason = exclusion(n, site, p.free[j], now); e.reason != "" {
				continue
			}
			e.metres = metres(i, site)
			e.gain = score{n.Size, 1, int64(n.Size * e.metres), now - site.Checked,
				uint64(len(p.sites)-j) << p.shift(i), 0}
		}
	}
	return p, nil
}

func (p *planningProblem) shift(i int) int { return 4 * (len(p.groups) - 1 - i) }

func (p *planningProblem) siteIndex(plan score, i int) int {
	return len(p.sites) - int((plan.choices>>p.shift(i))&15)
}

// Review the decoded assignment independently of the subset optimizations.
func (p *planningProblem) valid(plan score) bool {
	free := p.free
	var total score
	for i, n := range p.groups {
		j := p.siteIndex(plan, i)
		if j == len(p.sites) {
			continue
		}
		if j < 0 || p.edges[i][j].reason != "" || free[j] < n.Size {
			return false
		}
		free[j] -= n.Size
		total = total.plus(p.edges[i][j].gain)
	}
	return total == plan
}

// Nearest in entry order is the comparison baseline. The second heuristic
// recomputes the number of options after every placement.
func (p *planningProblem) greedy(fewestFirst bool) score {
	free := p.free
	done := [maxGroups]bool{}
	var result score
	for range p.groups {
		group, dest, bestCount := -1, -1, maxSites+1
		for i, n := range p.groups {
			if done[i] {
				continue
			}
			count, best := 0, -1
			for j := range p.sites {
				e := p.edges[i][j]
				if e.reason != "" || free[j] < n.Size {
					continue
				}
				count++
				if best == -1 || (!fewestFirst && e.metres < p.edges[i][best].metres) || (fewestFirst && e.gain.better(p.edges[i][best].gain)) {
					best = j
				}
			}
			if count < bestCount {
				group, dest, bestCount = i, best, count
			}
			if !fewestFirst {
				break
			}
		}
		done[group] = true
		if dest >= 0 {
			free[dest] -= p.groups[group].Size
			result = result.plus(p.edges[group][dest].gain)
		}
	}
	return result
}

type solution struct {
	nearest, fewest, joint score
	status                 string
}

var errPlan = errors.New("invalid allocation result")

func (p *planningProblem) solve(ctx context.Context, limit time.Duration) (solution, error) {
	if err := ctx.Err(); err != nil {
		return solution{}, err
	}
	end := time.Now().Add(limit)
	if deadline, ok := ctx.Deadline(); ok && deadline.Add(-250*time.Millisecond).Before(end) {
		end = deadline.Add(-250 * time.Millisecond)
	}
	r := solution{nearest: p.greedy(false), fewest: p.greedy(true), status: limited}
	if !p.valid(r.nearest) || !p.valid(r.fewest) {
		return solution{}, errPlan
	}
	r.joint = r.nearest
	if r.fewest.better(r.joint) {
		r.joint = r.fewest
	}
	best, complete := p.exact(func() bool { return ctx.Err() != nil || !time.Now().Before(end) })
	if err := ctx.Err(); err != nil {
		return solution{}, err
	}
	if complete {
		if !p.valid(best) || r.joint.better(best) {
			return solution{}, errPlan
		}
		r.joint, r.status = best, optimal
	}
	return r, nil
}

// For a given set of placed groups, every continuation sees the same remaining
// sites. Keep the best prefix per mask. Separate layers use each site once.
// Each group is already placed, newly placed or neither: O(sites * 3^groups).
func (p *planningProblem) exact(stop func() bool) (score, bool) {
	size := 1 << len(p.groups)
	weight := make([]int, size)
	for m := 1; m < size; m++ {
		weight[m] = weight[m&(m-1)] + p.groups[bits.TrailingZeros(uint(m))].Size
	}
	prev, next, gain := make([]score, size), make([]score, size), make([]score, size)
	trials := 0
	for j := range p.sites {
		if stop() {
			return score{}, false
		}
		clear(next)
		eligible := 0
		for i := range p.groups {
			if p.edges[i][j].reason == "" {
				eligible |= 1 << i
			}
		}
		for m := 1; m < size; m++ {
			gain[m] = gain[m&(m-1)].plus(p.edges[bits.TrailingZeros(uint(m))][j].gain)
		}
		for mask, prefix := range prev {
			if mask != 0 && prefix.groups == 0 {
				continue // unreachable
			}
			remaining := eligible &^ mask
			for t := remaining; ; t = (t - 1) & remaining {
				trials++
				if trials%256 == 0 && stop() {
					return score{}, false
				}
				if weight[t] <= p.free[j] {
					candidate := prefix.plus(gain[t])
					if candidate.better(next[mask|t]) {
						next[mask|t] = candidate
					}
				}
				if t == 0 {
					break
				}
			}
		}
		prev, next = next, prev
	}
	var best score
	for _, plan := range prev {
		if plan.better(best) {
			best = plan
		}
	}
	return best, !stop()
}
