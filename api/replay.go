package main

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"time"
)

// Independent fictional clock, starting at 23:58 IST. Each click advances
// one command. Only the server chooses the role, command and timestamp.
var replayStart = time.Date(2026, 12, 19, 23, 58, 0, 0, time.FixedZone("IST", 19800)).Unix()
var runPattern = regexp.MustCompile(`^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$`)

type replayAction struct {
	offset                 int64
	role, action, id, site string
	expected               int
	title                  string
}

var script = []replayAction{
	{60, "volunteer", "ask", "", "B", 200, "First family requests three places"},
	{70, "volunteer", "ask", "", "B", 200, "Second family requests the same places"},
	{75, "volunteer", "accept", "PN-001", "B", 403, "Cedar blocks volunteer approval"},
	{90, "B", "accept", "PN-001", "B", 200, "Garden Hall holds its last three places"},
	{95, "B", "accept", "PN-002", "B", 409, "Second hold blocked: no places left"},
	{130, "volunteer", "ask", "PN-002", "C", 200, "Second family requests River House"},
	{150, "C", "accept", "PN-002", "C", 200, "River House holds three places"},
	{360, "B", "arrive", "PN-001", "B", 200, "Garden Hall verifies the first arrival"},
	{480, "C", "arrive", "PN-002", "C", 200, "River House verifies the second arrival"},
}

type ReplayEvent struct {
	At     int64  `json:"at"`
	ID     string `json:"id"`
	Site   string `json:"site"`
	Action string `json:"action"`
	Role   string `json:"role"`
	Status int    `json:"status"`
	Title  string `json:"title"`
}
type ReplayState struct {
	Now    int64         `json:"now"`
	Events []ReplayEvent `json:"events"`
}

func (s *Shift) advance(next int) *Problem {
	run := s.Replay
	if next <= len(run.Events) {
		return nil
	}
	if next != len(run.Events)+1 || next > len(script) {
		return conflict("Reload the current replay before continuing.")
	}
	step := script[next-1]
	now := replayStart + step.offset
	s.expire(now)
	cmd := Command{Action: step.action, Site: step.site, ID: step.id}
	if step.id == "" {
		cmd.Need = Need{Origin: "stadium", Size: 3, Family: true, Access: true}
	} else {
		c := s.Cases[step.id]
		if c == nil {
			return conflict("The scenario changed. Restart the replay.")
		}
		cmd.Version = c.Version
		if step.action == "arrive" {
			cmd.Code = s.code(c)
		}
	}
	id, p := s.apply(step.role, cmd, now)
	status := http.StatusOK
	if p != nil {
		status = p.Status
	}
	if status != step.expected {
		return conflict("Unexpected decision. Restart the replay.")
	}
	if id == "" {
		id = cmd.ID
	}
	run.Now = now
	run.Events = append(run.Events, ReplayEvent{now, id, step.site, step.action, step.role, status, step.title})
	return nil
}

func (a *server) replay(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Run  string `json:"run"`
		Step int    `json:"step"`
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 512))
	dec.DisallowUnknownFields()
	if dec.Decode(&input) != nil || dec.Decode(&struct{}{}) != io.EOF || !runPattern.MatchString(input.Run) || input.Step < 0 || input.Step > len(script) {
		fail(w, 400, "Invalid replay request.")
		return
	}
	id, auth := a.credentials(r)
	if id == "" || auth == "" {
		fail(w, 401, "Reconnect to your demo shift.")
		return
	}
	ctx := r.Context()
	owner, err := a.db.load(ctx, id)
	if err != nil {
		unavailable(w, err)
		return
	}
	role, user, valid := owner.identity(auth, a.now())
	if !valid || role != "volunteer" {
		fail(w, 403, "Open replay in the volunteer workspace.")
		return
	}
	key := "replay:" + actorKey(id, user) + ":" + input.Run
	var issue *Problem
	// The step number is the retry key. Re-read on contention and return
	// the committed frame if this event has already been processed.
	load := func() (*Shift, error) {
		return a.change(ctx, key, func(s *Shift, _ int64) bool {
			issue = nil
			if s.Replay == nil {
				issue = conflict("Invalid replay.")
				return false
			}
			if input.Step <= len(s.Replay.Events) {
				return false
			}
			issue = s.advance(input.Step)
			return issue == nil
		})
	}
	s, err := load()
	if errors.Is(err, missing) {
		if input.Step != 0 {
			fail(w, 409, "Replay expired. Restart the scenario.")
			return
		}
		s = seed(replayStart)
		s.Replay = &ReplayState{Now: replayStart, Events: []ReplayEvent{}}
		err = a.db.save(ctx, key, s)
		if errors.Is(err, stale) {
			s, err = load()
		}
	}
	if err != nil {
		unavailable(w, err)
		return
	}
	if issue != nil {
		reply(w, issue.Status, issue)
		return
	}
	reply(w, 200, map[string]any{
		"now": s.Replay.Now, "events": s.Replay.Events, "total": len(script),
		"sites": map[string]*Site{"B": s.Sites["B"], "C": s.Sites["C"]}, "cases": s.Cases,
		"version": s.Version, "origin": origins["stadium"],
	})
}
