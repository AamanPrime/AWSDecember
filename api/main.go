//go:build !lambdaapi && !lambdaexpiry

package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	endpoint := os.Getenv("DYNAMODB_ENDPOINT")
	if endpoint == "" {
		endpoint = "http://127.0.0.1:8123"
	}
	db, err := database(ctx, endpoint)
	if err != nil {
		log.Fatal(err)
	}
	a := &server{db: db, now: clock}
	geoDB := db
	if endpoint := os.Getenv("TEAM_ENDPOINT"); endpoint != "" {
		teams, err := database(ctx, endpoint)
		if err != nil {
			log.Fatal(err)
		}
		a.db = splitStore{db, teams}
		geoDB = teams
	}
	if len(os.Args) > 1 && os.Args[1] == "geocode" {
		if err := a.geocode(ctx, os.Args[2:]); err != nil {
			log.Fatal(err)
		}
		return
	}
	go a.worker(ctx)
	go geoDB.expireLocalGeocodes(ctx)
	port := os.Getenv("PANAAH_PORT")
	if port == "" {
		port = "8080"
	}
	srv := &http.Server{Addr: "127.0.0.1:" + port, Handler: a.handler(), ReadHeaderTimeout: 5 * time.Second, WriteTimeout: 15 * time.Second}
	go func() { <-ctx.Done(); srv.Close() }()
	log.Println("Panaah: http://" + srv.Addr)
	if err := srv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}
