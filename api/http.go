package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"sort"
	"strings"

	"github.com/go-chi/chi/v5"
)

func reply(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}
func fail(w http.ResponseWriter, status int, msg string) { reply(w, status, Problem{status, msg}) }
func unavailable(w http.ResponseWriter, err error) {
	if errors.Is(err, missing) {
		fail(w, 401, "Start a new demo shift.")
		return
	}
	log.Print(err)
	fail(w, 503, "Cannot verify the shift. Check the database connection and retry.")
}
func token(s *Shift, role string) string {
	m := hmac.New(sha256.New, []byte(s.Secret))
	m.Write([]byte(role))
	return role + "." + hex.EncodeToString(m.Sum(nil))
}

// IAM identities and the public demo use separate key namespaces.
// Never accept a raw DynamoDB key (including a replay key) in a cookie.
type principalKey struct{}

func shiftKey(r *http.Request, value string) string {
	if len(value) != 48 {
		return ""
	}
	if _, err := hex.DecodeString(value); err != nil {
		return ""
	}
	if arn, ok := r.Context().Value(principalKey{}).(string); ok {
		return fmt.Sprintf("%x", sha256.Sum256([]byte(arn+":"+value)))
	}
	return value
}
func (a *server) credentials(r *http.Request) (string, string) {
	if key, auth, stamp := teamCredentials(r); key != "" && a.accountsEnabled() {
		header := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		if a.hosted && !a.public {
			header = r.Header.Get("X-Panaah-Token")
		}
		if !hmac.Equal([]byte(header), []byte(stamp)) {
			return "", ""
		}
		return key, auth
	}
	field := r.URL.Path == "/api/v1/journeys" || r.URL.Path == "/api/v1/route"
	name := "shift"
	if field {
		name = "field"
	}
	cookie, err := r.Cookie(name)
	if err != nil {
		return "", ""
	}
	id := shiftKey(r, cookie.Value)
	if field && id != "" {
		id = "field:" + id
	}
	if a.hosted && !a.public {
		return id, r.Header.Get("X-Panaah-Token")
	}
	auth, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok {
		return "", ""
	}
	return id, auth
}

// Each tab gets its own role token scoped to an isolated simulation.
func (a *server) launch(w http.ResponseWriter, r *http.Request) {
	if a.accountsEnabled() && a.resumeTeam(w, r) {
		return
	}
	role := r.URL.Query().Get("role")
	cookie, _ := r.Cookie("shift")
	var s *Shift
	id := ""
	err := missing
	if cookie != nil && shiftKey(r, cookie.Value) != "" && r.URL.Query().Get("reset") != "yes" {
		id = cookie.Value
		s, err = a.db.load(r.Context(), shiftKey(r, id))
	}
	if errors.Is(err, missing) {
		s = seed(a.now())
		if role != "volunteer" && s.Sites[role] == nil {
			fail(w, 400, "Choose a demo role.")
			return
		}
		id = randomID()
		err = a.db.save(r.Context(), shiftKey(r, id), s)
	}
	if err != nil {
		unavailable(w, err)
		return
	}
	if role != "volunteer" && s.Sites[role] == nil {
		fail(w, 400, "Choose a demo role.")
		return
	}
	http.SetCookie(w, &http.Cookie{Name: "shift", Value: id, Path: "/api/", HttpOnly: true, Secure: a.hosted, SameSite: http.SameSiteStrictMode, MaxAge: 86400})
	reply(w, 200, map[string]string{"token": token(s, role)})
}
func (a *server) session(w http.ResponseWriter, r *http.Request) {
	id, auth := a.credentials(r)
	if id == "" || auth == "" {
		fail(w, 401, "Demo session expired.")
		return
	}
	var role, user string
	var cmd Command
	key := r.Header.Get("Idempotency-Key")
	digest := ""
	write := r.Method == http.MethodPost
	if write {
		dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
		dec.DisallowUnknownFields()
		if len(key) < 8 || len(key) > 80 || dec.Decode(&cmd) != nil || dec.Decode(&struct{}{}) != io.EOF {
			fail(w, 400, "Invalid command or retry key.")
			return
		}
		b, _ := json.Marshal(cmd)
		digest = fmt.Sprintf("%x", sha256.Sum256(b))
	}
	var receipt Receipt
	s, err := a.change(r.Context(), id, func(s *Shift, now int64) bool {
		receipt = Receipt{}
		var valid bool
		role, user, valid = s.identity(auth, now)
		if !valid {
			receipt.Error = &Problem{401, "Shift changed. Reconnect to the current demo."}
			return false
		}
		if s.Replay != nil {
			receipt.Error = &Problem{403, "Use the separate replay workspace."}
			return false
		}
		if !write {
			return false
		}
		receiptKey := role + ":" + key
		if user != "" {
			receiptKey = user + ":" + key
		}
		if prior, ok := s.Receipts[receiptKey]; ok {
			receipt = prior
			if receipt.Digest != digest {
				receipt.Error = conflict("Retry key already used.")
			}
			return false
		}
		// Leave room to close every open case before the owner renews a full team shift.
		if s.Team != nil && len(s.Receipts) >= 440 && cmd.Action != "cancel" {
			receipt.Error = conflict("Shift limit reached. Cancel remaining cases and ask the owner to start another shift.")
			return false
		}
		if len(s.Receipts) >= 500 {
			receipt.Error = conflict("Demo complete. Reset the shift.")
			return false
		}
		if c := s.Cases[cmd.ID]; c != nil && user != "" &&
			((role == "volunteer" && c.Owner != user) || (role != "volunteer" && c.Site != role)) {
			receipt.Error = &Problem{403, "This request belongs to another workspace."}
			return false
		}
		action, issue := a.reviewed(s, actorKey(id, user), role, cmd, now)
		if issue != nil {
			receipt.Error = issue
			return false
		}
		cid, p := s.apply(role, action, now)
		if cid != "" && cmd.ID == "" && user != "" {
			s.Cases[cid].Owner = user
		}
		receipt = Receipt{digest, cid, p}
		if p != nil && cid == "" {
			return false
		}
		s.Receipts[receiptKey] = receipt
		return true
	})
	if err != nil {
		unavailable(w, err)
		return
	}
	if p := receipt.Error; p != nil {
		reply(w, p.Status, p)
		return
	}
	if !a.hosted {
		a.active.Store(id, a.now())
	}
	cases := []Case{}
	for _, c := range s.Cases {
		if (role != "volunteer" && c.Site != role) || (role == "volunteer" && c.Owner != user) {
			continue
		}
		copy := *c
		if role == "volunteer" && c.State == "HELD" {
			copy.Code = s.code(c)
		}
		if role != "volunteer" {
			copy.Events = nil
			for _, e := range c.Events {
				if e.Site == role {
					copy.Events = append(copy.Events, e)
				}
			}
		}
		cases = append(cases, copy)
	}
	sort.Slice(cases, func(i, j int) bool { return cases[i].ID > cases[j].ID })
	out := map[string]any{"now": a.now(), "role": role, "sites": s.Sites, "cases": cases, "origins": origins, "version": s.Version, "caseId": receipt.CaseID, "freshness": freshness, "accountsEnabled": a.accountsEnabled()}
	if s.Team != nil {
		out["team"] = s.Team.view(user)
		if role != "volunteer" {
			out["sites"] = map[string]*Site{role: s.Sites[role]}
		}
	}
	if role == "volunteer" {
		out["adviceMode"] = a.mode
		out["demoLocations"] = demoLocations(s.Sites)
	}
	reply(w, 200, out)
}
func (a *server) accountsEnabled() bool {
	return !a.hosted || os.Getenv("PANAAH_TEAMS") == "true"
}

func (a *server) handler() http.Handler {
	a.mode = adviceMode()
	r := chi.NewRouter()
	if a.public {
		r.Use(publicHeaders)
	}
	r.Route("/api/v1", func(r chi.Router) {
		r.Use(func(next http.Handler) http.Handler {
			return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if a.hosted && r.Context().Value(principalKey{}) == nil {
					fail(w, 403, "IAM identity required.")
					return
				}
				if r.Method == "POST" && r.Header.Get("Content-Type") != "application/json" {
					fail(w, 415, "Expected JSON.")
					return
				}
				next.ServeHTTP(w, r)
			})
		})
		r.Post("/demo", a.launch)
		r.Post("/field", a.field)
		r.Get("/shelters", a.shelters)
		r.Get("/weather", weather)
		r.Post("/road", a.road)
		r.Post("/allocate", a.allocate)
		r.Get("/journeys", a.journeys)
		r.Post("/journeys", a.journeys)
		r.Post("/route", a.route)
		if a.accountsEnabled() {
			r.Post("/account", a.account)
		}
		r.Get("/shift", a.session)
		r.Post("/commands", a.session)
		r.Post("/advice", a.advice)
		r.Post("/impact", a.impact)
		r.Post("/replay", a.replay)
	})
	if a.public {
		r.Get("/*", webAsset)
	} else if !a.hosted {
		r.Handle("/*", http.FileServer(http.Dir("../web/dist")))
	}
	return r
}
