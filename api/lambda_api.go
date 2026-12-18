//go:build lambdaapi

package main

import (
	"context"
	"log"
	"os"

	"github.com/aws/aws-lambda-go/lambda"
)

func main() {
	db, err := cloudDatabase(context.Background())
	if err != nil {
		log.Fatal(err)
	}
	lambda.Start(gateway(db, os.Getenv("PUBLIC_API_ID")))
}
