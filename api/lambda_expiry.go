//go:build lambdaexpiry

package main

import (
	"context"
	"github.com/aws/aws-lambda-go/lambda"
	"log"
)

func main() {
	db, err := cloudDatabase(context.Background())
	if err != nil {
		log.Fatal(err)
	}
	lambda.Start(func(ctx context.Context) error { return sweep(ctx, db, clock) })
}
