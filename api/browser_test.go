package main

import (
	"context"
	"encoding/json"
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
		var snapshot report
		if err = json.Unmarshal(b, &snapshot); err != nil {
			return nil, err
		}
		snapshot.Date = snapshot.Dates[len(snapshot.Dates)-1]
		snapshot.Period = "night"
		for i := range snapshot.Sites {
			s := &snapshot.Sites[i]
			s.Occupied = s.Nights[len(s.Nights)-1]
		}
		return &snapshot, nil
	}}
	go a.worker(t.Context())
	t.Fatal(http.ListenAndServe("127.0.0.1:8080", a.handler()))
}
