package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
)

func TestIndependentAccounts(t *testing.T) {
	endpoint := os.Getenv("DYNAMODB_ENDPOINT")
	if endpoint == "" {
		t.Skip("requires DynamoDB Local")
	}
	db, err := database(t.Context(), endpoint)
	if err != nil {
		t.Fatal(err)
	}
	name := "test-" + randomID()[:12]
	defer db.client.DeleteItem(t.Context(), &dynamodb.DeleteItemInput{TableName: &db.name, Key: pk("team::" + name)})
	t.Setenv("PANAAH_ADVICE", "send")
	now := int64(start)
	h := (&server{db: db, now: func() int64 { return now }}).handler()
	type client struct {
		cookie *http.Cookie
		stamp  string
	}
	call := func(c *client, path, body string, status int) []byte {
		t.Helper()
		method := "POST"
		if body == "" {
			method = "GET"
		}
		req := httptest.NewRequest(method, "/api/v1/"+path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		if c.cookie != nil {
			req.AddCookie(c.cookie)
		}
		req.Header.Set("Authorization", "Bearer "+c.stamp)
		req.Header.Set("Idempotency-Key", "same-key-"+path)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		if w.Code != status || strings.Contains(w.Body.String(), "PasswordHash") || strings.Contains(w.Body.String(), "SessionHash") {
			t.Fatalf("%s: got %d want %d", path, w.Code, status)
		}
		for _, cookie := range w.Result().Cookies() {
			if cookie.Name == "panaah_team" {
				if !cookie.HttpOnly || cookie.SameSite != http.SameSiteStrictMode {
					t.Fatal("missing cookie protections")
				}
				c.cookie = cookie
			}
		}
		return w.Body.Bytes()
	}
	password := randomID()
	account := func(c *client, action, user, role string, status int) {
		t.Helper()
		body, _ := json.Marshal(accountRequest{Action: action, Team: name, Username: user, Role: role, Password: password})
		call(c, "account", string(body), status)
		if status == 200 && (action == "create" || action == "login") {
			var data map[string]string
			json.Unmarshal(call(c, "demo?role=J&reset=yes", "{}", 200), &data)
			if data["role"] != role || !strings.HasPrefix(data["token"], "team:") {
				t.Fatal("role changed through demo launcher")
			}
			c.stamp = data["token"]
		}
	}
	owner, peer, desk, other := &client{}, &client{}, &client{}, &client{}
	account(owner, "create", "owner", "volunteer", 200)
	account(peer, "create", "owner", "volunteer", 409)
	ask := `{"action":"ask","origin":"stadium","site":"B","size":3,"family":true,"access":true}`
	call(owner, "commands", ask, 409)
	account(desk, "join", "desk", "B", 200)
	call(owner, "commands", ask, 409)
	account(owner, "reject", "desk", "", 200)
	for _, entry := range []struct {
		c          *client
		user, role string
	}{{peer, "peer", "volunteer"}, {desk, "desk", "B"}, {other, "other", "C"}} {
		account(entry.c, "join", entry.user, entry.role, 200)
		account(entry.c, "login", entry.user, entry.role, 403)
		account(owner, "approve", entry.user, "", 200)
		account(entry.c, "login", entry.user, entry.role, 200)
	}
	account(peer, "suspend", "desk", "", 403)
	account(owner, "reject", "desk", "", 403)
	if bytes.Contains(call(desk, "shift", "", 200), []byte("River House")) {
		t.Fatal("unassigned inventory exposed")
	}
	call(&client{owner.cookie, peer.stamp}, "shift", "", 401)
	s, err := db.load(t.Context(), "team::"+name)
	if err != nil || s.Team.Members["owner"].PasswordHash == password {
		t.Fatal("missing team or password hash")
	}
	req := strings.Replace(planBody, `"shiftVersion":1`, `"shiftVersion":`+string(mustJSON(s.Version)), 1)
	var preview comparison
	if err := json.Unmarshal(call(owner, "advice", req, 200), &preview); err != nil {
		t.Fatal(err)
	}
	p := preview.Rows[0].Joint
	if p.Site == nil || preview.Rows[0].Excluded["J"] != "NO_CARETAKER" {
		t.Fatal("planner must restrict suggestions to assigned shelters")
	}
	command := Command{Action: "askSuggested", Site: *p.Site, Need: exampleGroups[0], Advice: p.Advice}
	call(peer, "commands", string(mustJSON(command)), 409)
	call(owner, "commands", ask, 200)
	if bytes.Contains(call(peer, "shift", "", 200), []byte("PN-001")) {
		t.Fatal("another volunteer saw the request")
	}
	call(peer, "commands", `{"action":"cancel","id":"PN-001","version":1}`, 403)
	call(peer, "commands", ask, 200)
	accept := `{"action":"accept","id":"PN-001","version":1}`
	call(other, "commands", accept, 403)
	if bytes.Contains(call(desk, "commands", accept, 200), []byte(`"code"`)) {
		t.Fatal("caretaker received arrival code")
	}
	for _, c := range []*client{peer, other} {
		body := call(c, "shift", "", 200)
		if bytes.Contains(body, []byte("PN-001")) || bytes.Contains(body, []byte(`"code"`)) {
			t.Fatal("private case or code exposed")
		}
	}
	if !bytes.Contains(call(owner, "shift", "", 200), []byte(`"code"`)) {
		t.Fatal("owner cannot verify arrival")
	}
	account(owner, "renew", "", "", 409)
	account(owner, "suspend", "desk", "", 200)
	call(desk, "shift", "", 401)
	old := *peer
	account(peer, "logout", "", "", 200)
	call(&old, "shift", "", 401)
	account(peer, "login", "peer", "volunteer", 200)
	if !bytes.Contains(call(peer, "shift", "", 200), []byte("PN-002")) {
		t.Fatal("missing case after sign-in")
	}
	now += 12 * 3600
	call(peer, "shift", "", 401)
}

func mustJSON(v any) []byte {
	data, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return data
}
