package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"regexp"
	"strings"
	"unicode/utf8"

	"golang.org/x/crypto/bcrypt"
)

// Usernames and roles are scoped to a team. Membership, sessions and the
// inventory share a revision so a revoked session cannot win a write retry.
type Team struct {
	Name, Owner string
	Members     map[string]*member
}

type member struct {
	Role, Status, PasswordHash, SessionHash string
	Expires, RetryAfter                     int64
	Failures                                int
}

type accountRequest struct {
	Action   string `json:"action"`
	Team     string `json:"team"`
	Username string `json:"username"`
	Password string `json:"password"`
	Role     string `json:"role"`
}

var accountName = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{2,23}$`)

func actorKey(key, user string) string {
	if user != "" {
		return key + ":" + user
	}
	return key
}

func teamKey(r *http.Request, name string) string {
	realm, _ := r.Context().Value(principalKey{}).(string)
	return "team:" + realm + ":" + name
}

func fingerprint(value string) string {
	hash := sha256.Sum256([]byte(value))
	return hex.EncodeToString(hash[:])
}

func (a *server) teamCookie(w http.ResponseWriter, value string) {
	age := 12 * 3600
	if value == "" {
		age = -1
	}
	http.SetCookie(w, &http.Cookie{Name: "panaah_team", Value: value, MaxAge: age, Path: "/api/",
		HttpOnly: true, Secure: a.hosted, SameSite: http.SameSiteStrictMode})
}

func teamCredentials(r *http.Request) (string, string, string) {
	cookie, err := r.Cookie("panaah_team")
	if err != nil {
		return "", "", ""
	}
	name, auth, _ := strings.Cut(cookie.Value, ".")
	if !accountName.MatchString(name) || auth == "" {
		return "", "", ""
	}
	// A tab must present the matching session fingerprint as well as the cookie.
	return teamKey(r, name), auth, "team:" + fingerprint("tab:"+cookie.Value)
}

func (s *Shift) identity(auth string, now int64) (role, user string, ok bool) {
	id, secret, _ := strings.Cut(auth, ".")
	if s.Team == nil {
		return id, "", hmac.Equal([]byte(auth), []byte(token(s, id)))
	}
	m := s.Team.Members[id]
	if m == nil || m.Status != "active" || now >= m.Expires || secret == "" ||
		!hmac.Equal([]byte(m.SessionHash), []byte(fingerprint(secret))) {
		return "", "", false
	}
	return m.Role, id, true
}

func (t *Team) hasDesk(site string) bool {
	if t == nil {
		return true // Anonymous shifts can open any caretaker desk.
	}
	for _, m := range t.Members {
		if m.Status == "active" && m.Role == site {
			return true
		}
	}
	return false
}

func (t *Team) view(user string) map[string]any {
	out := map[string]any{"name": t.Name, "username": user, "admin": user == t.Owner}
	if t.Members[user].Role == "volunteer" {
		desks := map[string]bool{}
		for _, m := range t.Members {
			if m.Status == "active" && m.Role != "volunteer" {
				desks[m.Role] = true
			}
		}
		out["desks"] = desks
	}
	if user == t.Owner {
		members := map[string]any{}
		for id, m := range t.Members {
			members[id] = map[string]string{"role": m.Role, "status": m.Status}
		}
		out["members"] = members
	}
	return out
}

func (a *server) resumeTeam(w http.ResponseWriter, r *http.Request) bool {
	key, auth, stamp := teamCredentials(r)
	if key == "" {
		return false
	}
	s, err := a.db.load(r.Context(), key)
	if err != nil && !errors.Is(err, missing) {
		unavailable(w, err)
		return true
	}
	if s != nil {
		if role, user, valid := s.identity(auth, a.now()); valid {
			if r.URL.Path == "/api/v1/field" {
				reply(w, 200, map[string]any{"token": stamp, "role": role, "team": s.Team.view(user), "accountsEnabled": true, "routes": os.Getenv("GOOGLE_MAPS_API_KEY") != ""})
			} else {
				reply(w, 200, map[string]string{"token": stamp, "role": role})
			}
			return true
		}
	}
	a.teamCookie(w, "")
	return false
}

func (a *server) account(w http.ResponseWriter, r *http.Request) {
	var input accountRequest
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024))
	dec.DisallowUnknownFields()
	if dec.Decode(&input) != nil || dec.Decode(&struct{}{}) != io.EOF {
		fail(w, 400, "Invalid account request.")
		return
	}
	if input.Action == "logout" || input.Action == "approve" || input.Action == "suspend" || input.Action == "reject" || input.Action == "renew" {
		a.manageTeam(w, r, input)
		return
	}
	name := strings.ToLower(strings.TrimSpace(input.Team))
	user := strings.ToLower(strings.TrimSpace(input.Username))
	if !accountName.MatchString(name) || !accountName.MatchString(user) ||
		utf8.RuneCountInString(input.Password) < 12 || len(input.Password) > 72 {
		fail(w, 422, "Use 3–24 letters, digits, underscores or hyphens for each name and a password of 12 characters or more (72 bytes maximum).")
		return
	}
	key := teamKey(r, name)
	now, secret := a.now(), randomID()
	signIn := func(m *member) {
		m.Expires, m.SessionHash = now+12*3600, fingerprint(secret)
		m.Failures, m.RetryAfter = 0, 0
	}
	deny := func() { fail(w, 401, "Check the team, username and password, or try again later.") }
	switch input.Action {
	case "create", "join":
		hash, err := bcrypt.GenerateFromPassword([]byte(input.Password), bcrypt.DefaultCost)
		if err != nil {
			fail(w, 422, "Choose another password.")
			return
		}
		m := &member{PasswordHash: string(hash), Role: "volunteer", Status: "active"}
		if input.Action == "create" {
			signIn(m)
			s := seed(now)
			s.Team = &Team{Name: name, Owner: user, Members: map[string]*member{user: m}}
			if err := a.db.save(r.Context(), key, s); err != nil {
				if errors.Is(err, stale) {
					fail(w, 409, "That team already exists. Sign in or request access.")
				} else {
					unavailable(w, err)
				}
				return
			}
		} else {
			m.Role, m.Status = input.Role, "pending"
			added := false
			_, err := a.change(r.Context(), key, func(s *Shift, _ int64) bool {
				added = s.Team != nil && len(s.Team.Members) < 32 && s.Team.Members[user] == nil &&
					(m.Role == "volunteer" || s.Sites[m.Role] != nil)
				if added {
					s.Team.Members[user] = m
				}
				return added
			})
			if err != nil && !errors.Is(err, missing) {
				unavailable(w, err)
			} else if !added {
				fail(w, 409, "Check the team name, role and username. Teams allow 32 accounts.")
			} else {
				reply(w, 200, map[string]string{"status": "pending"})
			}
			return
		}
	case "login":
		s, err := a.db.load(r.Context(), key)
		if err != nil && !errors.Is(err, missing) {
			unavailable(w, err)
			return
		}
		if err != nil || s.Team == nil || s.Team.Members[user] == nil {
			deny()
			return
		}
		m := s.Team.Members[user]
		if m.RetryAfter > now {
			deny()
			return
		}
		correct := bcrypt.CompareHashAndPassword([]byte(m.PasswordHash), []byte(input.Password)) == nil
		ok, blocked := false, false
		_, err = a.change(r.Context(), key, func(current *Shift, at int64) bool {
			ok, blocked = false, false
			account := current.Team.Members[user]
			if account == nil || account.PasswordHash != m.PasswordHash || account.RetryAfter > at {
				return false
			}
			if !correct {
				account.Failures++
				if account.Failures >= 5 {
					account.RetryAfter, account.Failures = at+60, 0
				}
				return true
			}
			if account.Status != "active" {
				blocked = true
				return false
			}
			signIn(account)
			ok = true
			return true
		})
		if err != nil {
			unavailable(w, err)
			return
		}
		if blocked {
			fail(w, 403, "The team owner must approve your access before you sign in.")
			return
		}
		if !ok {
			deny()
			return
		}
	default:
		fail(w, 400, "Unknown account action.")
		return
	}
	a.teamCookie(w, name+"."+user+"."+secret)
	reply(w, 200, map[string]string{"status": "active"})
}

func (a *server) manageTeam(w http.ResponseWriter, r *http.Request, input accountRequest) {
	key, auth := a.credentials(r)
	if !strings.HasPrefix(key, "team:") || auth == "" {
		fail(w, 401, "Sign in again.")
		return
	}
	allowed, active := false, false
	_, err := a.change(r.Context(), key, func(s *Shift, now int64) bool {
		allowed, active = false, false
		_, user, ok := s.identity(auth, now)
		if !ok || s.Team == nil {
			return false
		}
		if input.Action == "logout" {
			s.Team.Members[user].SessionHash = ""
			allowed = true
			return true
		}
		if user != s.Team.Owner {
			return false
		}
		if input.Action == "renew" {
			for _, c := range s.Cases {
				if c.State != "ADMITTED" && c.State != "CANCELLED" {
					active = true
					return false
				}
			}
			next := seed(now)
			next.Journeys = s.Journeys
			next.Team, next.Version = s.Team, s.Version
			for _, m := range next.Team.Members {
				m.SessionHash = ""
			}
			*s = *next
		} else {
			m := s.Team.Members[input.Username]
			if m == nil || input.Username == user {
				return false
			}
			switch input.Action {
			case "reject":
				if m.Status != "pending" {
					return false
				}
				delete(s.Team.Members, input.Username)
			case "suspend":
				m.Status, m.SessionHash = "suspended", ""
			case "approve":
				m.Status = "active"
			}
		}
		allowed = true
		return true
	})
	if err != nil {
		unavailable(w, err)
	} else if active {
		fail(w, 409, "Complete or cancel all open cases before starting another shift.")
	} else if !allowed {
		fail(w, 403, "Check your team permissions and session.")
	} else {
		if input.Action == "logout" || input.Action == "renew" {
			a.teamCookie(w, "")
		}
		reply(w, 200, map[string]bool{"ok": true})
	}
}
