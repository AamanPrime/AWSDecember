package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"slices"
	"strings"
	"time"
)

func (a *server) field(w http.ResponseWriter, r *http.Request) {
	if a.accountsEnabled() && a.resumeTeam(w, r) {
		return
	}
	var doc *Shift
	if c, e := r.Cookie("field"); e == nil && shiftKey(r, c.Value) != "" {
		doc, e = a.db.load(r.Context(), "field:"+shiftKey(r, c.Value))
		if e != nil && !errors.Is(e, missing) {
			unavailable(w, e)
			return
		}
	}
	if doc == nil {
		id := randomID()
		doc = &Shift{Secret: randomID()}
		if err := a.db.save(r.Context(), "field:"+shiftKey(r, id), doc); err != nil {
			unavailable(w, err)
			return
		}
		http.SetCookie(w, &http.Cookie{Name: "field", Value: id, Path: "/api/", HttpOnly: true, Secure: a.hosted, SameSite: http.SameSiteStrictMode, MaxAge: 86400})
	}
	reply(w, 200, map[string]any{"token": token(doc, "volunteer"), "role": "volunteer", "accountsEnabled": a.accountsEnabled()})
}

func inputJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192))
	dec.DisallowUnknownFields()
	if dec.Decode(v) != nil || dec.Decode(&struct{}{}) != io.EOF {
		fail(w, 400, "Invalid request.")
		return false
	}
	return true
}

type party struct {
	location
	Size    int    `json:"size"`
	Purpose string `json:"purpose"`
	Access  bool   `json:"access"`
}

func (g party) valid() bool {
	return g.delhi() && g.Size >= 1 && g.Size <= 20 && slices.Contains([]string{"Families", "Women", "General"}, g.Purpose)
}
func (g party) fits(s shelter, extra int) bool {
	n := s.available(extra)
	return !g.Access && s.located() && s.Purpose == g.Purpose && n != nil && *n >= g.Size
}

type allocation struct {
	Groups  []party  `json:"groups"`
	Extra   int      `json:"extra"`
	Exclude []string `json:"exclude"`
}

func (req allocation) plan(ctx context.Context, data *report) (*comparison, error) {
	// Interleave each group's nearest eligible options so a distant group
	// doesn't lose every candidate to a cluster near the first origin.
	lists := make([][]shelter, len(req.Groups))
	needs := make([]Need, len(req.Groups))
	for i, g := range req.Groups {
		needs[i] = Need{Size: g.Size}
		for _, s := range data.Sites {
			if g.fits(s, req.Extra) && !slices.Contains(req.Exclude, s.Code) {
				lists[i] = append(lists[i], s)
			}
		}
		slices.SortStableFunc(lists[i], func(a, b shelter) int {
			if a.Occupied == nil && b.Occupied != nil {
				return 1
			}
			if b.Occupied == nil && a.Occupied != nil {
				return -1
			}
			return g.metres(a.point()) - g.metres(b.point())
		})
	}
	candidates := map[string]shelter{}
	shift := Shift{Sites: map[string]*Site{}}
	for rank := 0; rank < maxSites; rank++ {
		for _, list := range lists {
			if rank >= len(list) || len(candidates) == maxSites {
				continue
			}
			s := list[rank]
			candidates[s.Code] = s
			shift.Sites[s.Code] = &Site{ID: s.Code, Free: *s.available(req.Extra), Checked: 1}
		}
	}
	p, issue := buildProblem(&shift, needs, 1, func(i int, s *Site) int { return req.Groups[i].metres(candidates[s.ID].point()) })
	if issue != nil {
		return nil, errPlan
	}
	for i, g := range req.Groups {
		for j, s := range p.sites {
			if !g.fits(candidates[s.ID], req.Extra) {
				p.edges[i][j] = option{reason: "INELIGIBLE"}
			} else if candidates[s.ID].Occupied == nil {
				p.edges[i][j].gain.assumed = g.Size
			}
		}
	}
	sol, err := p.solve(ctx, 250*time.Millisecond)
	if err != nil {
		return nil, err
	}
	out := &comparison{IssuedAt: data.Retrieved, Status: sol.status, Joint: coverage{sol.joint.people, sol.joint.groups}, Nearest: coverage{sol.nearest.people, sol.nearest.groups}}
	out.Version = data.DemandVersion
	for i := range needs {
		out.Rows = append(out.Rows, planRow{Joint: p.placement(sol.joint, i, sol.status), Nearest: p.placement(sol.nearest, i, sol.status)})
	}
	return out, nil
}
func (a *server) allocate(w http.ResponseWriter, r *http.Request) {
	var req allocation
	if !inputJSON(w, r, &req) {
		return
	}
	if len(req.Groups) < 1 || len(req.Groups) > 10 || req.Extra < 0 || req.Extra > 50 || len(req.Exclude) > 383 || slices.ContainsFunc(req.Groups, func(g party) bool { return !g.valid() }) {
		fail(w, 422, "Use 1–10 groups of 1–20 people, Delhi origins and 0–50% overflow.")
		return
	}
	data, err := a.planningReport(r.Context())
	if err != nil {
		fail(w, 503, "Report unavailable.")
		return
	}
	result, err := req.plan(r.Context(), data)
	if err != nil {
		fail(w, 503, "Unable to validate plan.")
		return
	}
	reply(w, 200, result)
}

type journey struct {
	ID      string `json:"id"`
	Owner   string `json:"owner"`
	Code    string `json:"code"`
	Size    int    `json:"size"`
	Purpose string `json:"purpose"`
	State   string `json:"state"`
	Started int64  `json:"started"`
	Updated int64  `json:"updated"`
}
type journeyCommand struct {
	ID      string `json:"id"`
	State   string `json:"state"`
	Code    string `json:"code"`
	Size    int    `json:"size"`
	Purpose string `json:"purpose"`
}

func (s *Shift) record(user string, cmd journeyCommand, now int64, site *shelter) *Problem {
	for i := range s.Journeys {
		j := &s.Journeys[i]
		if j.Owner != user || j.ID != cmd.ID {
			continue
		}
		if cmd.State == "planned" {
			if j.Code == cmd.Code && j.Size == cmd.Size && j.Purpose == cmd.Purpose {
				return nil
			}
			return conflict("Journey ID already used.")
		}
		if cmd.State == j.State {
			return nil
		}
		allowed := map[string][]string{"planned": {"travelling", "cancelled"}, "travelling": {"arrived", "cancelled", "turned away"}, "arrived": {"admitted", "turned away"}}
		if !slices.Contains(allowed[j.State], cmd.State) {
			return conflict("Journey changed. Reload before continuing.")
		}
		j.State, j.Updated = cmd.State, now
		return nil
	}
	if cmd.State != "planned" {
		return invalid("Unknown journey.")
	}
	if len(s.Journeys) >= 200 {
		return conflict("Journey log full.")
	}
	if site == nil || !site.located() || site.Free == nil || *site.Free < cmd.Size || cmd.Size < 1 || cmd.Size > 20 || site.Purpose != cmd.Purpose || !slices.Contains([]string{"General", "Families", "Women"}, cmd.Purpose) {
		return conflict("Check purpose, location and available space before planning again.")
	}
	s.Journeys = append(s.Journeys, journey{cmd.ID, user, cmd.Code, cmd.Size, cmd.Purpose, cmd.State, now, now})
	return nil
}
func (a *server) journeys(w http.ResponseWriter, r *http.Request) {
	key, auth := a.credentials(r)
	if key == "" || auth == "" {
		fail(w, 401, "Sign in again.")
		return
	}
	var cmd journeyCommand
	var site *shelter
	write := r.Method == "POST"
	if write {
		if !inputJSON(w, r, &cmd) {
			return
		}
		if len(cmd.ID) != 36 || strings.Trim(cmd.ID, "0123456789abcdef-") != "" {
			fail(w, 400, "Invalid journey ID.")
			return
		}
		if cmd.State == "planned" || cmd.State == "travelling" {
			code := cmd.Code
			if cmd.State == "travelling" {
				doc, e := a.db.load(r.Context(), key)
				if e != nil {
					unavailable(w, e)
					return
				}
				_, owner, ok := doc.identity(auth, a.now())
				for _, j := range doc.Journeys {
					if ok && j.ID == cmd.ID && j.Owner == owner {
						code = j.Code
					}
				}
			}
			data, err := a.planningReport(r.Context())
			if err != nil {
				fail(w, 503, "No report available.")
				return
			}
			for _, s := range data.Sites {
				if s.Code == code {
					if !strings.HasPrefix(key, "team:") {
						s.Free = s.available(0)
					}
					site = &s
					break
				}
			}
		}
	}
	var issue *Problem
	var owner string
	var s *Shift
	var err error
	if write && strings.HasPrefix(key, "team:") {
		s, owner, issue, err = a.coordinate(r.Context(), key, auth, cmd, site)
	} else {
		s, err = a.change(r.Context(), key, func(s *Shift, now int64) bool {
			role, user, ok := s.identity(auth, now)
			if !ok || role != "volunteer" || s.Replay != nil {
				issue = &Problem{403, "Volunteer access required."}
				return false
			}
			owner = user
			if !write {
				return false
			}
			issue = s.record(user, cmd, now, site)
			return issue == nil
		})
	}
	if err != nil {
		unavailable(w, err)
		return
	}
	if issue != nil {
		reply(w, issue.Status, issue)
		return
	}
	mine := []journey{}
	for _, j := range s.Journeys {
		if j.Owner == owner {
			mine = append(mine, j)
		}
	}
	slices.Reverse(mine)
	reply(w, 200, mine)
}
