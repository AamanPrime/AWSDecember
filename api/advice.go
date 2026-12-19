package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"os"
	"regexp"
	"time"
)

const advicePolicy = "whole-v1"

func adviceMode() string {
	switch mode := os.Getenv("PANAAH_ADVICE"); mode {
	case "preview", "send":
		return mode
	}
	return "off"
}

var draftID = regexp.MustCompile(`^[A-Za-z0-9-]{1,36}$`)

type comparisonRequest struct {
	Version int `json:"shiftVersion"`
	Drafts  []struct {
		ID     string `json:"draftId"`
		Origin string `json:"origin"`
		Size   int    `json:"size"`
		Family *bool  `json:"family"`
		Access *bool  `json:"access"`
	} `json:"drafts"`
}

type AdviceRef struct {
	V            int    `json:"v"`
	Policy       string `json:"policy"`
	DraftID      string `json:"draftId"`
	ShiftVersion int    `json:"shiftVersion"`
	SiteVersion  int    `json:"siteVersion"`
	IssuedAt     int64  `json:"issuedAt"`
	Deadline     int64  `json:"deadline"`
	MAC          string `json:"mac"`
}

// Only an exact recommendation for this volunteer, need and revision is
// actionable. A suggestion is deliberately short-lived and stores no state.
func (ref AdviceRef) sign(s *Shift, key, role, site string, n Need) string {
	ref.MAC = ""
	mac := hmac.New(sha256.New, []byte(s.Secret))
	b, _ := json.Marshal(struct {
		Domain, Shift, Role, Site string
		Need                      Need
		Ref                       AdviceRef
	}{"advice/v1", key, role, site, n, ref})
	mac.Write(b)
	return hex.EncodeToString(mac.Sum(nil))
}

type placement struct {
	Site   *string    `json:"site"`
	Metres int        `json:"m,omitempty"`
	Reason string     `json:"reason,omitempty"`
	Advice *AdviceRef `json:"advice,omitempty"`
}

type planRow struct {
	ID       string            `json:"draftId"`
	Nearest  placement         `json:"nearest"`
	Joint    placement         `json:"joint"`
	Excluded map[string]string `json:"excluded"`
}

type coverage struct {
	People int `json:"people"`
	Groups int `json:"groups"`
}

type comparison struct {
	Policy   string         `json:"policy"`
	Status   string         `json:"status"`
	Version  int            `json:"shiftVersion"`
	IssuedAt int64          `json:"issuedAt"`
	Deadline int64          `json:"deadline"`
	Nearest  coverage       `json:"nearest"`
	Joint    coverage       `json:"joint"`
	Rows     []planRow      `json:"rows"`
	Excess   map[string]int `json:"excessPending"`
}

func (p *planningProblem) placement(plan score, i int, status string) placement {
	if j := p.siteIndex(plan, i); j < len(p.sites) {
		return placement{Site: &p.sites[j].ID, Metres: p.edges[i][j].metres}
	}
	for j := range p.sites {
		if p.edges[i][j].reason == "" {
			if status == limited {
				return placement{Reason: "LIMIT_UNASSIGNED"}
			}
			return placement{Reason: "COMPETING_DEMAND"}
		}
	}
	return placement{Reason: "NO_ELIGIBLE_SITE"}
}

func (a *server) advice(w http.ResponseWriter, r *http.Request) {
	if a.mode == "off" {
		fail(w, 404, "Group planning is disabled.")
		return
	}
	key, auth := a.credentials(r)
	if key == "" || auth == "" {
		fail(w, 401, "Start a demo shift.")
		return
	}
	var req comparisonRequest
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	dec.DisallowUnknownFields()
	if dec.Decode(&req) != nil || dec.Decode(&struct{}{}) != io.EOF || req.Version <= 0 {
		fail(w, 400, "Invalid comparison request.")
		return
	}
	seen := make(map[string]bool)
	groups := make([]Need, 0, len(req.Drafts))
	for _, d := range req.Drafts {
		if !draftID.MatchString(d.ID) || seen[d.ID] || d.Family == nil || d.Access == nil {
			fail(w, 422, "Each group needs a unique ID and explicit family and access requirements.")
			return
		}
		seen[d.ID] = true
		groups = append(groups, Need{d.Origin, d.Size, *d.Family, *d.Access})
	}
	s, role, now := a.planningShift(w, r, key, auth)
	if s == nil {
		return
	}
	_, user, _ := s.identity(auth, now)
	a.compare(w, r, actorKey(key, user), role, now, s, req, groups)
}

// Unlike change(), a preview must not persist even an overdue expiry.
func (a *server) planningShift(w http.ResponseWriter, r *http.Request, key, auth string) (*Shift, string, int64) {
	s, err := a.db.load(r.Context(), key)
	if err != nil {
		unavailable(w, err)
		return nil, "", 0
	}
	now := a.now()
	role, _, valid := s.identity(auth, now)
	if !valid {
		fail(w, 401, "Shift changed. Reload to reconnect.")
		return nil, "", 0
	}
	if s.Replay != nil || role != "volunteer" || !authorized(role, "advise", nil, Need{}, now) {
		fail(w, 403, "Only the shift volunteer can plan groups.")
		return nil, "", 0
	}
	return s, role, now
}

func (a *server) compare(w http.ResponseWriter, r *http.Request, key, role string, now int64, s *Shift, req comparisonRequest, groups []Need) {
	deadline := now + 30
	pending := make(map[string]int)
	for _, c := range s.Cases {
		if c.Until > 0 {
			deadline = min(deadline, c.Until)
		}
		if c.State == "PENDING" {
			pending[c.Site] += c.Size
		}
	}
	if s.Version != req.Version || deadline <= now {
		fail(w, 409, "Shift changed. Refresh and compare again.")
		return
	}
	excess := make(map[string]int)
	for id, site := range s.Sites {
		if site.Checked > 0 && site.Checked <= now && site.Checked+freshness > now {
			deadline = min(deadline, site.Checked+freshness)
		}
		if pending[id] > site.Free {
			excess[id] = pending[id] - site.Free
		}
	}
	p, issue := newProblem(s, groups, now)
	if issue != nil {
		reply(w, issue.Status, issue)
		return
	}
	result, err := p.solve(r.Context(), 100*time.Millisecond)
	if err != nil {
		fail(w, 503, "Could not verify suggestions. Retry comparison.")
		return
	}
	out := comparison{Policy: advicePolicy, Status: result.status, Version: s.Version, IssuedAt: now, Deadline: deadline,
		Nearest: coverage{result.nearest.people, result.nearest.groups}, Joint: coverage{result.joint.people, result.joint.groups}, Excess: excess}
	for i, d := range req.Drafts {
		row := planRow{ID: d.ID, Nearest: p.placement(result.nearest, i, ""), Joint: p.placement(result.joint, i, result.status), Excluded: make(map[string]string)}
		for j, site := range p.sites {
			if reason := p.edges[i][j].reason; reason != "" {
				row.Excluded[site.ID] = reason
			}
		}
		if a.mode == "send" && result.status == optimal && row.Joint.Site != nil {
			id := *row.Joint.Site
			ref := AdviceRef{V: 1, Policy: advicePolicy, DraftID: d.ID, ShiftVersion: s.Version, SiteVersion: s.Sites[id].Version, IssuedAt: now, Deadline: deadline}
			ref.MAC = ref.sign(s, key, role, id, groups[i])
			row.Joint.Advice = &ref
		}
		out.Rows = append(out.Rows, row)
	}
	if a.now() >= deadline {
		fail(w, 409, "Comparison expired. Refresh and compare again.")
		return
	}
	reply(w, 200, out)
}

// Called after receipt lookup on every conditional-write attempt. Transform a
// copy so the original command and its digest survive contention and retries.
func (a *server) reviewed(s *Shift, key, role string, cmd Command, now int64) (Command, *Problem) {
	ref := cmd.Advice
	if cmd.Action != "askSuggested" && ref == nil {
		return cmd, nil
	}
	if cmd.Action != "askSuggested" || ref == nil || cmd.ID != "" || cmd.Version != 0 || cmd.Code != "" || cmd.Free != 0 {
		return Command{}, invalid("Invalid suggested request.")
	}
	if role != "volunteer" || !authorized(role, "advise", nil, Need{}, now) {
		return Command{}, &Problem{403, "Only the shift volunteer can request a suggestion."}
	}
	site := s.Sites[cmd.Site]
	if a.mode != "send" || ref.V != 1 || ref.Policy != advicePolicy ||
		!hmac.Equal([]byte(ref.MAC), []byte(ref.sign(s, key, role, cmd.Site, cmd.Need))) ||
		now < ref.IssuedAt || now >= ref.Deadline || ref.ShiftVersion != s.Version ||
		site == nil || site.Version != ref.SiteVersion || exclusion(cmd.Need, site, s.budget(site, now), now) != "" {
		return Command{}, conflict("Suggestion changed or expired. Replan and review before sending.")
	}
	return Command{Action: "ask", Need: cmd.Need, Site: cmd.Site}, nil
}
