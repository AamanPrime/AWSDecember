package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"testing"
)

// CI only: never ask the government website for data during a test.
func TestBrowserServer(t *testing.T) {
	if os.Getenv("PANAAH_BROWSER_TEST") != "1" {
		t.Skip("explicit browser fixture only")
	}
	db := indexedTable(t)
	a := server{db: db, now: clock, fetchReport: func(context.Context) (*report, error) {
		b, err := os.ReadFile("../web/public/directory.json")
		if err != nil {
			return nil, err
		}
		// The directory stores retrieved as text. The API stamps its own Unix time.
		var directory struct {
			Dates []string  `json:"dates"`
			Sites []shelter `json:"sites"`
		}
		if err = json.Unmarshal(b, &directory); err != nil {
			return nil, err
		}
		// The final column can be empty. Use one populated night for all sites.
		for i := len(directory.Dates) - 1; i >= 0; i-- {
			populated := false
			for j := range directory.Sites {
				s := &directory.Sites[j]
				if len(s.Nights) != i+1 {
					return nil, errors.New("invalid directory history")
				}
				s.Occupied = s.Nights[i]
				populated = populated || s.Occupied != nil
			}
			if populated {
				return &report{Dates: directory.Dates[:i+1], Sites: directory.Sites, Date: directory.Dates[i], Period: "night"}, nil
			}
			for j := range directory.Sites {
				directory.Sites[j].Nights = directory.Sites[j].Nights[:i]
			}
		}
		return nil, errors.New("no populated directory night")
	}}
	go a.worker(t.Context())
	t.Fatal(http.ListenAndServe("127.0.0.1:8080", a.handler()))
}
