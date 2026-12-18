package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"sync"
	"testing"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
)

const start = 1800000000

var family = Need{"stadium", 3, true, true}

func TestCedar(t *testing.T) {
	for _, c := range []struct {
		role, site string
		allow      bool
	}{
		{"B", "B", true}, {"volunteer", "B", false}, {"A", "B", false}, {"D", "D", false},
		{"G", "G", false}, {"A", "A", false}, {"C", "C", true},
	} {
		if authorized(c.role, "accept", seed(start).Sites[c.site], family, start) != c.allow {
			t.Fatal(c)
		}
	}
}

func TestUnassignedFollowUp(t *testing.T) {
	s := seed(start)
	cmd := Command{Need: family, Action: "help"}
	if _, p := s.apply("B", cmd, start); p == nil || p.Status != 403 {
		t.Fatal("caretaker created a volunteer follow-up")
	}
	id, p := s.apply("volunteer", cmd, start)
	if p != nil || s.Cases[id].Site != "" {
		t.Fatal(p)
	}
	if _, p = s.apply("B", Command{Action: "accept", ID: id, Version: 1}, start); p == nil || p.Status != 403 {
		t.Fatal("unassigned case was accepted")
	}
	// Re-selection takes the original requirements from the stored case.
	retry := Command{Action: "ask", ID: id, Version: 1, Site: "A", Need: Need{Size: 1}}
	if _, p = s.apply("volunteer", retry, start); p == nil {
		t.Fatal("accepted a site without step-free access")
	}
	retry.Site = "B"
	if _, p = s.apply("volunteer", retry, start); p != nil || s.Cases[id].Need != family {
		t.Fatal(s.Cases[id], p)
	}
}

func TestCodeLockout(t *testing.T) {
	s := seed(start)
	id, p := s.apply("volunteer", Command{Need: family, Action: "ask", Site: "B"}, start)
	if p != nil {
		t.Fatal(p)
	}
	if _, p = s.apply("B", Command{Action: "accept", ID: id, Version: 1}, start); p != nil {
		t.Fatal(p)
	}
	c := s.Cases[id]
	code := s.code(c)
	for attempt := 1; attempt <= 5; attempt++ {
		if _, p = s.apply("B", Command{Action: "arrive", ID: id, Version: 2, Code: "invalid"}, start+1); p == nil || c.Tries != attempt {
			t.Fatal(c, p)
		}
	}
	if _, p = s.apply("B", Command{Action: "arrive", ID: id, Version: c.Version, Code: code}, start+2); p == nil || c.State != "OPEN" || s.Sites["B"].Free != 3 || s.Sites["B"].Held != 0 {
		t.Fatal(c, p)
	}
}

func TestDeadlineAndIsolation(t *testing.T) {
	endpoint := os.Getenv("DYNAMODB_ENDPOINT")
	if endpoint == "" {
		t.Skip("set DYNAMODB_ENDPOINT for DynamoDB Local")
	}
	ctx := context.Background()
	db, err := database(ctx, endpoint)
	if err != nil {
		t.Fatal(err)
	}
	for _, offset := range []int64{-1, 0, 1} {
		t.Run(fmt.Sprintf("arrival%+ds", offset), func(t *testing.T) {
			s := seed(start)
			shiftID := randomID()
			if err := db.save(ctx, shiftID, s); err != nil {
				t.Fatal(err)
			}
			defer db.client.DeleteItem(ctx, &dynamodb.DeleteItemInput{TableName: aws.String(table), Key: pk(shiftID)})
			now := int64(start)
			handler := (&server{db: db, now: func() int64 { return now }}).handler()
			call := func(auth string, cmd Command, status int) []Case {
				t.Helper()
				method, path := "POST", "/api/v1/commands"
				if cmd.Action == "" {
					method, path = "GET", "/api/v1/shift"
				}
				data, _ := json.Marshal(cmd)
				req := httptest.NewRequest(method, path, bytes.NewReader(data))
				req.AddCookie(&http.Cookie{Name: "shift", Value: shiftID})
				req.Header.Set("Authorization", "Bearer "+auth)
				req.Header.Set("Idempotency-Key", randomID())
				req.Header.Set("Content-Type", "application/json")
				w := httptest.NewRecorder()
				handler.ServeHTTP(w, req)
				if w.Code != status {
					t.Fatalf("got %d for %s, want %d: %s", w.Code, cmd.Action, status, w.Body)
				}
				var response struct{ Cases []Case }
				if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil {
					t.Fatal(err)
				}
				return response.Cases
			}
			v, b := token(s, "volunteer"), token(s, "B")
			call(token(seed(start), "volunteer"), Command{}, 401)
			call("B."+v, Command{}, 401)
			c := call(v, Command{Action: "ask", Site: "B", Need: family}, 200)[0]
			accept := Command{Action: "accept", ID: c.ID, Version: c.Version}
			call(v, accept, 403)
			call(token(s, "C"), accept, 403)
			now = c.Until
			call(b, accept, 409)
			c = call(v, Command{}, 200)[0]
			if c.State != "OPEN" {
				t.Fatal(c)
			}
			c = call(v, Command{Action: "ask", Site: "B", ID: c.ID, Version: c.Version}, 200)[0]
			call(b, accept, 409)
			accept.Version = c.Version
			if held := call(b, accept, 200)[0]; held.Code != "" || held.State != "HELD" {
				t.Fatal("unexpected caretaker response")
			}
			c = call(v, Command{}, 200)[0]
			if len(c.Code) != 6 {
				t.Fatal("missing volunteer code")
			}
			now = c.Until + offset
			want, free := 409, 3
			if offset < 0 {
				want, free = 200, 0
			}
			arrive := Command{Action: "arrive", ID: c.ID, Version: c.Version, Code: c.Code}
			call(b, arrive, want)
			call(b, arrive, 409)
			after, err := db.load(ctx, shiftID)
			if err != nil {
				t.Fatal(err)
			}
			if site := after.Sites["B"]; site.Free != free || site.Held != 0 || after.expire(now+600) {
				t.Fatal(site)
			}
		})
	}
}

func TestHandoff(t *testing.T) {
	for _, end := range []string{"expiry", "cancel", "arrive", "withdraw", "retry"} {
		t.Run(end, func(t *testing.T) {
			s := seed(start)
			if ids := s.matches(family, start); ids[0] != "B" {
				t.Fatal(ids)
			}
			id, err := s.apply("volunteer", Command{Need: family, Action: "ask", Site: "B"}, start)
			if err != nil {
				t.Fatal(err)
			}
			c := s.Cases[id]
			do := func(role, act, code string) *Problem {
				_, p := s.apply(role, Command{Action: act, ID: id, Version: c.Version, Code: code}, start+2)
				return p
			}
			if do("volunteer", "accept", "") == nil || do("A", "accept", "") == nil || do("B", "accept", "") != nil {
				t.Fatal(c)
			}
			if c.State != "HELD" || s.Sites["B"].Free != 0 {
				t.Fatal(c)
			}
			code := s.code(c)
			switch end {
			case "expiry":
				if s.expire(c.Until-1) || !s.expire(c.Until) || do("B", "arrive", code) == nil {
					t.Fatal(c)
				}
			case "arrive":
				if do("B", "arrive", "wrong") == nil || do("B", "arrive", code) != nil || c.State != "ADMITTED" {
					t.Fatal(c)
				}
			case "cancel":
				if do("volunteer", "cancel", "") != nil || do("volunteer", "cancel", "") == nil {
					t.Fatal(c)
				}
			case "withdraw", "retry":
				if do("B", "withdraw", "") != nil || s.Sites["B"].matches(family, start+3) {
					t.Fatal(c)
				}
				if end == "retry" {
					_, p := s.apply("volunteer", Command{Action: "ask", Site: "C", ID: id, Version: c.Version}, start+4)
					if p != nil || c.Site != "C" || do("B", "accept", "") == nil {
						t.Fatal(c, p)
					}
				}
			}
			s.expire(start + 1000)
			want := 3
			if end == "arrive" {
				want = 0
			}
			if site := s.Sites["B"]; site.Free != want || site.Held != 0 {
				t.Fatal(site)
			}
		})
	}
}
func BenchmarkMatch(b *testing.B) {
	for _, n := range []int{3, 100, 383} {
		s := seed(start)
		b.Run(fmt.Sprint(n), func(b *testing.B) {
			s.Sites = map[string]*Site{}
			for i := 0; i < n; i++ {
				id := fmt.Sprint(i)
				s.Sites[id] = &Site{ID: id, Point: Point{X: i * 31 % 1000, Y: i * 27 % 800}, Free: 3, Family: true, Access: true, Checked: start}
			}
			for b.Loop() {
				s.matches(family, start)
			}
		})
	}
}

func TestConcurrentHolds(t *testing.T) {
	endpoint := os.Getenv("DYNAMODB_ENDPOINT")
	if endpoint == "" {
		t.Skip("set DYNAMODB_ENDPOINT for DynamoDB Local")
	}
	ctx := context.Background()
	db, err := database(ctx, endpoint)
	if err != nil {
		t.Fatal(err)
	}
	id := randomID()
	s := seed(start)
	for i := 0; i < 20; i++ {
		if _, p := s.apply("volunteer", Command{Action: "ask", Site: "B", Need: family}, start); p != nil {
			t.Fatal(p)
		}
	}
	if err := db.save(ctx, id, s); err != nil {
		t.Fatal(err)
	}
	defer db.client.DeleteItem(ctx, &dynamodb.DeleteItemInput{TableName: aws.String(table), Key: pk(id)})
	handler := (&server{db: db, now: func() int64 { return start + 1 }}).handler()
	accept := func(i int) int {
		body, _ := json.Marshal(Command{Action: "accept", ID: fmt.Sprintf("PN-%03d", i), Version: 1})
		req := httptest.NewRequest("POST", "/api/v1/commands", bytes.NewReader(body))
		req.AddCookie(&http.Cookie{Name: "shift", Value: id})
		req.Header.Set("Authorization", "Bearer "+token(s, "B"))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Idempotency-Key", fmt.Sprintf("approve-%d", i))
		resp := httptest.NewRecorder()
		handler.ServeHTTP(resp, req)
		return resp.Code
	}
	gate := make(chan struct{})
	var ready sync.WaitGroup
	ready.Add(20)
	type result struct{ i, code int }
	out := make(chan result, 20)
	for i := 1; i <= 20; i++ {
		go func() { ready.Done(); <-gate; out <- result{i, accept(i)} }()
	}
	ready.Wait()
	close(gate)
	winner := 0
	for range 20 {
		r := <-out
		if r.code == 200 && winner == 0 {
			winner = r.i
		} else if r.code != 409 {
			t.Errorf("Unexpected approval result: %v", r)
		}
	}
	if winner == 0 || accept(winner) != 200 {
		t.Fatal("expected one repeatable approval")
	}
	res, err := db.load(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	held := 0
	for _, c := range res.Cases {
		if c.State == "HELD" {
			held++
		}
	}
	if b := res.Sites["B"]; b.Free != 0 || b.Held != 3 || held != 1 {
		t.Fatal(b, held)
	}
	t.Log("20 concurrent approvals, 1 offer, 3 held, 0 free; retry idempotent")
}
