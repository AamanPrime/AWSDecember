package main

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	_ "embed"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"math"
	"net/http"
	"sort"
	"time"

	cedar "github.com/cedar-policy/cedar-go"
)

//go:embed handoff.cedar
var policies []byte
var rules = mustPolicies()

func mustPolicies() *cedar.PolicySet {
	p, err := cedar.NewPolicySetFromBytes("handoff.cedar", policies)
	if err != nil {
		panic(err)
	}
	return p
}

const freshness = 15 * 60

type Point struct {
	Name string `json:"name"`
	X    int    `json:"x"`
	Y    int    `json:"y"`
}
type Site struct {
	Point
	ID      string `json:"id"`
	Area    string `json:"area"`
	Free    int    `json:"free"`
	Held    int    `json:"held"`
	Family  bool   `json:"family"`
	Access  bool   `json:"access"`
	Checked int64  `json:"checked"`
	Version int    `json:"version"`
}
type Event struct {
	At    int64  `json:"at"`
	Site  string `json:"site"`
	Label string `json:"label"`
}
type Need struct {
	Origin string `json:"origin"`
	Size   int    `json:"size"`
	Family bool   `json:"family"`
	Access bool   `json:"access"`
}
type Case struct {
	Need
	Owner   string  `json:"owner,omitempty"`
	ID      string  `json:"id"`
	Site    string  `json:"site"`
	State   string  `json:"state"`
	Version int     `json:"version"`
	Until   int64   `json:"until"`
	Tries   int     `json:"tries"`
	Events  []Event `json:"events"`
	Code    string  `json:"code,omitempty"`
}
type Command struct {
	Need
	Action  string     `json:"action"`
	ID      string     `json:"id"`
	Site    string     `json:"site"`
	Version int        `json:"version"`
	Code    string     `json:"code"`
	Free    int        `json:"free"`
	Advice  *AdviceRef `json:"advice,omitempty"`
}
type Shift struct {
	Demand   map[string]inbound `json:",omitempty"`
	Feed     *feedCache         `json:",omitempty"`
	Geo      map[string]profile `json:",omitempty"`
	Journeys []journey          `json:",omitempty"`
	Team     *Team              `json:",omitempty"`
	Version  int
	Replay   *ReplayState `json:",omitempty"`
	Secret   string
	Sites    map[string]*Site
	Cases    map[string]*Case
	Receipts map[string]Receipt
}
type Receipt struct {
	Digest string
	CaseID string
	Error  *Problem
}
type Problem struct {
	Status  int    `json:"status"`
	Message string `json:"message"`
}

func conflict(s string) *Problem { return &Problem{http.StatusConflict, s} }
func invalid(s string) *Problem  { return &Problem{http.StatusUnprocessableEntity, s} }
func randomID() string {
	b := make([]byte, 24)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}

// Local map pixels at the reference scale. Locations and inventory are demo data.
var origins = map[string]Point{
	"stadium": {"JLN Stadium, Gate 1", 486, 439},
	"aiims":   {"AIIMS, Gate 4", 319, 585},
	"market":  {"Khan Market", 468, 266},
	"station": {"Nizamuddin Station", 703, 376},
	"ina":     {"INA Metro Station", 319, 513},
	"india":   {"India Gate", 490, 149},
}

func seed(now int64) *Shift {
	s := &Shift{Secret: randomID(), Sites: map[string]*Site{}, Cases: map[string]*Case{}, Receipts: map[string]Receipt{}}
	for _, site := range []Site{
		{Point{"Garden Hall", 583, 367}, "B", "Jangpura", 3, 0, true, true, now - 120, 1},
		{Point{"River House", 650, 552}, "C", "Lajpat Nagar", 6, 0, true, true, now - 180, 1},
		{Point{"Lodhi Shelter", 294, 377}, "A", "Lodhi Colony", 12, 0, true, false, now - 240, 1},
		{Point{"Seva Kendra", 390, 600}, "E", "South Extension", 8, 0, true, true, now - 65, 1},
		{Point{"Market Hall", 378, 187}, "D", "Khan Market", 8, 0, true, true, now - 2700, 1},
		{Point{"Nizam House", 767, 300}, "F", "Sarai Kale Khan", 0, 0, true, false, now - 60, 1},
		{Point{"Nehru Hall", 171, 566}, "G", "Sarojini Nagar", 9, 0, false, true, now - 180, 1},
		{Point{"Daya Centre", 800, 663}, "H", "Ashram", 2, 0, true, true, now - 140, 1},
		{Point{"Shanti Hall", 253, 695}, "J", "Green Park", 16, 0, true, true, now - 210, 1},
		{Point{"Central Haven", 568, 157}, "K", "Pragati Maidan", 5, 0, true, true, now - 120, 1},
	} {
		s.Sites[site.ID] = &site
	}
	return s
}
func (site *Site) suitable(n Need) bool {
	return (!n.Family || site.Family) && (!n.Access || site.Access)
}
func (site *Site) matches(n Need, now int64) bool {
	return site.suitable(n) && site.Checked+freshness > now && site.Free >= n.Size
}
func (s *Shift) matches(n Need, now int64) []string {
	o := origins[n.Origin]
	ids := []string{}
	for id, site := range s.Sites {
		if s.Team.hasDesk(site.ID) && site.matches(n, now) {
			ids = append(ids, id)
		}
	}
	dist := func(site *Site) float64 { return math.Hypot(float64(o.X-site.X), float64(o.Y-site.Y)) }
	sort.Slice(ids, func(i, j int) bool {
		a, b := s.Sites[ids[i]], s.Sites[ids[j]]
		if dist(a) != dist(b) {
			return dist(a) < dist(b)
		}
		if a.Checked != b.Checked {
			return a.Checked > b.Checked
		}
		return a.ID < b.ID
	})
	return ids
}
func authorized(role, action string, site *Site, n Need, now int64) bool {
	kind := "Caretaker"
	if role == "volunteer" {
		kind = "Volunteer"
	}
	ctx := cedar.RecordMap{
		"own":      cedar.Boolean(role == "volunteer"), // Team case ownership is checked before dispatch.
		"assigned": cedar.Boolean(site != nil && role == site.ID),
		"fresh":    cedar.Boolean(site != nil && site.Checked+freshness > now),
		"suitable": cedar.Boolean(site != nil && site.suitable(n)),
	}
	decision, d := cedar.Authorize(rules, cedar.EntityMap{}, cedar.Request{
		Principal: cedar.NewEntityUID(cedar.EntityType(kind), cedar.String(role)),
		Action:    cedar.NewEntityUID("Action", cedar.String(action)),
		Resource:  cedar.NewEntityUID("Shift", "current"), Context: cedar.NewRecord(ctx),
	})
	return len(d.Errors) == 0 && decision == cedar.Allow
}
func (s *Shift) code(c *Case) string {
	mac := hmac.New(sha256.New, []byte(s.Secret))
	fmt.Fprintf(mac, "%s:%s:%d", c.ID, c.Site, c.Version)
	return fmt.Sprintf("%06d", binary.BigEndian.Uint32(mac.Sum(nil))%1000000)
}
func (c *Case) move(now int64, state, label string, ttl int64) {
	c.Events = append(c.Events, Event{now, c.Site, label})
	c.State = state
	c.Version++
	c.Until = 0
	if ttl > 0 {
		c.Until = now + ttl
	}
}
func (s *Shift) release(c *Case) {
	if c.State == "HELD" {
		site := s.Sites[c.Site]
		site.Free += c.Size
		site.Held -= c.Size
		site.Version++
	}
}
func (s *Shift) expire(now int64) bool {
	changed := false
	for _, c := range s.Cases {
		if c.Until == 0 || c.Until > now {
			continue
		}
		label := "No reply in 90 seconds"
		if c.State == "HELD" {
			label = "Offer expired"
		}
		s.release(c)
		c.move(now, "OPEN", label, 0)
		changed = true
	}
	return changed
}
func (s *Shift) apply(role string, cmd Command, now int64) (string, *Problem) {
	c := s.Cases[cmd.ID]
	action := cmd.Action
	site := s.Sites[cmd.Site]
	newCase := cmd.ID == "" && (action == "ask" || action == "help")
	if action != "update" && !newCase {
		if c == nil {
			return "", invalid("Request not found.")
		}
		if action != "ask" {
			site = s.Sites[c.Site]
		}
		cmd.Need = c.Need
	}
	// An unassigned follow-up has no shelter. Only the volunteer may manage it.
	if site == nil && (action == "ask" || action == "update") {
		return "", invalid("Choose a shelter.")
	}
	if !authorized(role, action, site, cmd.Need, now) {
		return "", &Problem{403, "Cedar denied this action. Check the role, shelter and status update."}
	}
	if action == "update" {
		if cmd.Version != site.Version {
			return "", conflict("Availability changed. Review the latest count.")
		}
		if cmd.Free < 0 || cmd.Free > 100 {
			return "", invalid("Enter 0 to 100 uncommitted places.")
		}
		site.Free = cmd.Free
		site.Checked = now
		site.Version++
		return "", nil
	}
	if c != nil && cmd.Version != c.Version {
		return "", conflict("Request changed. Review its current status.")
	}
	if newCase || action == "ask" {
		if _, ok := origins[cmd.Origin]; !ok || cmd.Size < 1 || cmd.Size > 20 {
			return "", invalid("Choose a landmark and 1–20 people.")
		}
		if action == "ask" && !s.Team.hasDesk(site.ID) {
			return "", conflict("No approved caretaker at this shelter. Choose another site.")
		}
		if action == "ask" && !site.matches(cmd.Need, now) {
			return "", conflict("Shelter no longer matches. Choose another site.")
		}
		if c == nil {
			if len(s.Cases) >= 60 {
				return "", conflict("Demo limit reached. Start a new shift.")
			}
			c = &Case{Need: cmd.Need, ID: fmt.Sprintf("PN-%03d", len(s.Cases)+1)}
			s.Cases[c.ID] = c
		} else if c.State != "OPEN" && c.State != "HELP" {
			return "", conflict("This request is already active or closed.")
		}
		if action == "help" {
			c.move(now, "HELP", "Flagged for follow-up", 0)
			return c.ID, nil
		}
		c.Site = site.ID
		c.move(now, "PENDING", "Sent to caretaker", 90)
		return c.ID, nil
	}
	switch {
	case action == "cancel" && c.State != "ADMITTED" && c.State != "CANCELLED":
		s.release(c)
		c.move(now, "CANCELLED", "Cancelled by volunteer", 0)
	case action == "help" && c.State == "OPEN":
		c.move(now, "HELP", "Flagged for follow-up", 0)
	case action == "accept" && c.State == "PENDING":
		if site.Free < c.Size {
			c.move(now, "OPEN", "Places just taken", 0)
			return c.ID, conflict("Places just taken. The volunteer can choose a backup.")
		}
		site.Free -= c.Size
		site.Held += c.Size
		site.Version++
		c.Tries = 0
		c.move(now, "HELD", "Places held by caretaker", 600)
	case action == "decline" && c.State == "PENDING":
		c.move(now, "OPEN", "Declined by caretaker", 0)
	case action == "withdraw" && c.State == "HELD":
		s.release(c)
		// A withdrawn offer requires fresh confirmation before reuse.
		site.Checked = 0
		c.move(now, "OPEN", "Offer withdrawn", 0)
	case action == "arrive" && c.State == "HELD":
		if !hmac.Equal([]byte(cmd.Code), []byte(s.code(c))) {
			c.Tries++
			if c.Tries >= 5 {
				s.release(c)
				c.move(now, "OPEN", "Code locked after five attempts", 0)
			}
			return c.ID, invalid("Incorrect arrival code. Verify it with the volunteer.")
		}
		site.Held -= c.Size
		site.Version++
		c.move(now, "ADMITTED", "Arrival confirmed", 0)
	default:
		return "", conflict("Action unavailable for this request.")
	}
	return c.ID, nil
}
func clock() int64 { return time.Now().Unix() }
