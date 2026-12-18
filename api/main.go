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
	go a.worker(ctx)
	srv := &http.Server{Addr: "127.0.0.1:8080", Handler: a.handler(), ReadHeaderTimeout: 5 * time.Second, WriteTimeout: 15 * time.Second}
	go func() { <-ctx.Done(); srv.Close() }()
	log.Println("Panaah demo: http://127.0.0.1:8080")
	if err := srv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}
