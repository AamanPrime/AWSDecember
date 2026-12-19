package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
)

const planBody = `{"shiftVersion":1,"drafts":[
{"draftId":"a","origin":"ina","size":3,"access":true,"family":true},
{"draftId":"b","origin":"aiims","size":8,"access":true,"family":true},
{"draftId":"c","origin":"aiims","size":9,"access":true,"family":true}]}`

// A read-only store makes an accidental expiry write during preview fail.
type snapshotStore struct{ shift *Shift }

func (db snapshotStore) load(context.Context, string) (*Shift, error) { return db.shift, nil }
func (db snapshotStore) save(context.Context, string, *Shift) error {
	panic("preview attempted a write")
}

func callPlanner(h http.Handler, id, auth, path, body, key string) *httptest.ResponseRecorder {
	r := httptest.NewRequest("POST", "/api/v1/"+path, strings.NewReader(body))
	r.AddCookie(&http.Cookie{Name: "shift", Value: id})
	r.Header.Set("Authorization", "Bearer "+auth)
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Idempotency-Key", key)
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

func preview(t *testing.T, h http.Handler, id, auth string) comparison {
	t.Helper()
	w := callPlanner(h, id, auth, "advice", planBody, "")
	var result comparison
	if w.Code != 200 || w.Header().Get("Cache-Control") != "no-store" || json.Unmarshal(w.Body.Bytes(), &result) != nil || len(result.Rows) != 3 {
		t.Fatal(w.Code, w.Body)
	}
	return result
}

func TestAdvicePreview(t *testing.T) {
	t.Setenv("PANAAH_ADVICE", "preview")
	s := seed(start)
	s.Version = 1
	a := &server{db: snapshotStore{s}, now: func() int64 { return start }}
	h := a.handler()
	id, auth := randomID(), token(s, "volunteer")
	before, _ := json.Marshal(s)
	result := preview(t, h, id, auth)
	after, _ := json.Marshal(s)
	if !bytes.Equal(before, after) || result.Joint != (coverage{20, 3}) || result.Nearest != (coverage{11, 2}) ||
		result.Rows[0].Joint.Advice != nil || result.Rows[0].Joint.Metres != 2267 || result.Rows[2].Nearest.Reason != "COMPETING_DEMAND" {
		t.Fatal(result)
	}
	check := func(body, token string, want int) {
		t.Helper()
		w := callPlanner(h, id, token, "advice", body, "")
		if w.Code != want || strings.Contains(w.Body.String(), s.Secret) {
			t.Fatal(want, w.Code, w.Body)
		}
	}
	check(planBody, "", 401)
	check(planBody, token(s, "J"), 403)
	check(planBody+"{}", auth, 400)
	check(planBody+strings.Repeat(" ", 4096), auth, 400)
	check(strings.Replace(planBody, `"size":3`, `"free":99`, 1), auth, 400)
	check(strings.Replace(planBody, `"size":3`, `"size":0`, 1), auth, 422)
	check(strings.Replace(planBody, `"draftId":"b"`, `"draftId":"a"`, 1), auth, 422)
	check(strings.Replace(planBody, `"access":true,`, "", 1), auth, 422)
	check(strings.Replace(planBody, `"access":true`, `"access":null`, 1), auth, 422)
	check(strings.Replace(planBody, `"shiftVersion":1`, `"shiftVersion":2`, 1), auth, 409)
	s.Replay = &ReplayState{}
	check(planBody, auth, 403)
	s.Replay = nil
	s.Cases["1"] = &Case{State: "PENDING", Site: "E", Need: exampleGroups[2], Until: start + 7}
	result = preview(t, h, id, auth)
	if result.Deadline != start+7 || result.Excess["E"] != 1 || result.Rows[1].Excluded["E"] != "PENDING_BUDGET" {
		t.Fatal(result)
	}
	s.Cases["1"].Until = start
	check(planBody, auth, 409)
	if s.Cases["1"].State != "PENDING" {
		t.Fatal("preview expired a case")
	}
	t.Setenv("PANAAH_ADVICE", "off")
	h = a.handler()
	check(planBody, auth, 404)
}

func TestAdviceBinding(t *testing.T) {
	t.Setenv("PANAAH_ADVICE", "send")
	s := seed(start)
	s.Version = 1
	s.Sites["B"].Checked = start - 899
	a := &server{db: snapshotStore{s}, now: func() int64 { return start }}
	key := randomID()
	result := preview(t, a.handler(), key, token(s, "volunteer"))
	ref := result.Rows[0].Joint.Advice
	if ref == nil || ref.Deadline != start+1 || ref.SiteVersion != 1 {
		t.Fatal(ref)
	}
	cmd := Command{Action: "askSuggested", Need: exampleGroups[0], Site: "J", Advice: ref}
	ok, err := a.reviewed(s, key, "volunteer", cmd, start)
	if err != nil || ok.Action != "ask" || ok.Advice != nil || ok.Need != cmd.Need {
		t.Fatal(ok, err)
	}
	reject := func(c Command, id, role string, now int64, status int) {
		t.Helper()
		if _, issue := a.reviewed(s, id, role, c, now); issue == nil || issue.Status != status {
			t.Fatal("invalid suggestion passed", issue)
		}
	}
	reject(cmd, key, "volunteer", start+1, 409)
	reject(cmd, key, "volunteer", start-1, 409)
	reject(cmd, randomID(), "volunteer", start, 409)
	reject(cmd, key, "J", start, 403)
	bad := cmd
	bad.Size++
	reject(bad, key, "volunteer", start, 409)
	bad = cmd
	bad.Site = "E"
	reject(bad, key, "volunteer", start, 409)
	bad = cmd
	bad.Action = "ask"
	reject(bad, key, "volunteer", start, 422)
	ref.Deadline++
	reject(cmd, key, "volunteer", start, 409)
	ref.Deadline--
	s.Sites["J"].Version++
	reject(cmd, key, "volunteer", start, 409)
	s.Sites["J"].Version--
	s.Version++
	reject(cmd, key, "volunteer", start, 409)
}

func TestAdviceConcurrentSend(t *testing.T) {
	db := indexedTable(t)
	t.Setenv("PANAAH_ADVICE", "send")
	now := int64(start)
	h := (&server{db: db, now: func() int64 { return now }}).handler()
	for _, sameKey := range []bool{true, false} {
		now = start
		s := seed(now)
		id, auth := randomID(), token(s, "volunteer")
		if err := db.save(t.Context(), id, s); err != nil {
			t.Fatal(err)
		}
		row := preview(t, h, id, auth).Rows[0]
		cmd := Command{Action: "askSuggested", Need: exampleGroups[0], Site: "J", Advice: row.Joint.Advice}
		data, _ := json.Marshal(cmd)
		const n = 10
		results := make(chan int, n)
		gate := make(chan struct{})
		var ready sync.WaitGroup
		ready.Add(n)
		for i := range n {
			key := fmt.Sprintf("suggest-%d", i)
			if sameKey {
				key = "suggest-0"
			}
			go func() {
				ready.Done()
				<-gate
				results <- callPlanner(h, id, auth, "commands", string(data), key).Code
			}()
		}
		ready.Wait()
		close(gate)
		success := 0
		for range n {
			switch code := <-results; code {
			case 200:
				success++
			case 409:
			default:
				t.Fatal(code)
			}
		}
		if sameKey && success != n || !sameKey && success != 1 {
			t.Fatalf("same key %v: %d accepted", sameKey, success)
		}
		stored, err := db.load(t.Context(), id)
		if err != nil || stored.Version != 2 || len(stored.Cases) != 1 || len(stored.Receipts) != 1 || stored.Cases["PN-001"].State != "PENDING" || stored.Sites["J"].Free != 16 {
			t.Fatal("bad committed request", err)
		}
		if sameKey {
			now += 40
			t.Setenv("PANAAH_ADVICE", "off")
			disabled := (&server{db: db, now: func() int64 { return now }}).handler()
			response := callPlanner(disabled, id, auth, "commands", string(data), "suggest-0")
			if response.Code != 200 || !strings.Contains(response.Body.String(), `"caseId":"PN-001"`) {
				t.Fatal(response.Code, response.Body)
			}
			changed := strings.Replace(string(data), `"size":3`, `"size":2`, 1)
			if callPlanner(disabled, id, auth, "commands", changed, "suggest-0").Code != 409 {
				t.Fatal("accepted changed retry")
			}
		}
	}
}

// Force another actor to commit between the planner's read and PutItem.
type beforeSave struct {
	store
	once      sync.Once
	intervene func()
}

func (db *beforeSave) save(ctx context.Context, key string, s *Shift) error {
	db.once.Do(db.intervene)
	return db.store.save(ctx, key, s)
}

func TestAdviceRechecksOnContention(t *testing.T) {
	db := indexedTable(t)
	t.Setenv("PANAAH_ADVICE", "send")
	for _, mode := range []string{"manual", "update", "expiry"} {
		t.Run(mode, func(t *testing.T) {
			now := int64(start)
			id := randomID()
			s := seed(now)
			if mode == "expiry" {
				s.Cases["PN-001"] = &Case{ID: "PN-001", Need: family, Site: "B", State: "PENDING", Until: now + 1}
			}
			if err := db.save(t.Context(), id, s); err != nil {
				t.Fatal(err)
			}
			other := &server{db: db, now: func() int64 { return now }}
			race := &beforeSave{store: db, intervene: func() {
				if mode == "expiry" {
					now++
				}
				_, err := other.change(t.Context(), id, func(cur *Shift, at int64) bool {
					if mode == "expiry" {
						return false
					}
					role := "volunteer"
					cmd := Command{Action: "ask", Need: family, Site: "B"}
					if mode == "update" {
						role = "J"
						cmd = Command{Action: "update", Site: "J", Version: 1, Free: 14}
					}
					if _, issue := cur.apply(role, cmd, at); issue != nil {
						t.Fatal(issue)
					}
					return true
				})
				if err != nil {
					t.Fatal(err)
				}
			}}
			h := (&server{db: race, now: other.now}).handler()
			auth := token(s, "volunteer")
			row := preview(t, h, id, auth).Rows[0]
			data, _ := json.Marshal(Command{Action: "askSuggested", Need: exampleGroups[0], Site: "J", Advice: row.Joint.Advice})
			if w := callPlanner(h, id, auth, "commands", string(data), "race-send"); w.Code != 409 {
				t.Fatal(w.Code, w.Body)
			}
			got, err := db.load(t.Context(), id)
			if err != nil || got.Version != 2 || len(got.Receipts) != 0 {
				t.Fatal("unexpected update", err)
			}
			if mode == "expiry" && got.Cases["PN-001"].State != "OPEN" {
				t.Fatal("expiry lost")
			}
		})
	}
}
