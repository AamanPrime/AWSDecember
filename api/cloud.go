package main

import (
	"context"
	"errors"
	"os"
	"strconv"

	"github.com/aws/aws-lambda-go/events"
	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/awslabs/aws-lambda-go-api-proxy/httpadapter"
)

func cloudDatabase(ctx context.Context) (ddb, error) {
	name := os.Getenv("SHIFT_TABLE")
	if name == "" {
		return ddb{}, errors.New("SHIFT_TABLE is required")
	}
	cfg, err := config.LoadDefaultConfig(ctx)
	if err != nil {
		return ddb{}, err
	}
	return ddb{dynamodb.NewFromConfig(cfg), name}, nil
}

func gateway(db ddb, publicID string) func(context.Context, events.APIGatewayV2HTTPRequest) (events.APIGatewayV2HTTPResponse, error) {
	api := &server{db: db, now: clock, hosted: true}
	adapter := httpadapter.NewV2(api.handler())
	demo := httpadapter.NewV2((&server{db: db, now: clock, hosted: true, public: true}).handler())
	return func(ctx context.Context, event events.APIGatewayV2HTTPRequest) (events.APIGatewayV2HTTPResponse, error) {
		// API Gateway sets requestContext.apiId. Headers cannot opt the IAM
		// endpoint into public access, even when both use this binary.
		if publicID != "" && event.RequestContext.APIID == publicID {
			ctx = context.WithValue(ctx, principalKey{}, "demo:"+publicID)
			return demo.ProxyWithContext(ctx, event)
		}
		auth := event.RequestContext.Authorizer
		if auth == nil || auth.IAM == nil || auth.IAM.UserARN == "" {
			return events.APIGatewayV2HTTPResponse{StatusCode: 403, Body: `{"message":"IAM identity required."}`}, nil
		}
		ctx = context.WithValue(ctx, principalKey{}, auth.IAM.UserARN)
		return adapter.ProxyWithContext(ctx, event)
	}
}

// The deadline index is eventually consistent. Re-read each shift consistently
// and reuse change's revision check before releasing any inventory.
func sweep(ctx context.Context, db ddb, now func() int64) error {
	api := &server{db: db, now: now, hosted: true}
	pages := dynamodb.NewQueryPaginator(db.client, &dynamodb.QueryInput{
		TableName: aws.String(db.name), IndexName: aws.String("ByDeadline"),
		KeyConditionExpression:   aws.String("#q = :q AND #due <= :now"),
		ExpressionAttributeNames: map[string]string{"#q": "queue", "#due": "due"},
		ExpressionAttributeValues: map[string]types.AttributeValue{
			":q":   &types.AttributeValueMemberS{Value: "active"},
			":now": &types.AttributeValueMemberN{Value: strconv.FormatInt(now(), 10)},
		},
	})
	for pages.HasMorePages() {
		page, err := pages.NextPage(ctx)
		if err != nil {
			return err
		}
		for _, item := range page.Items {
			id, ok := item["id"].(*types.AttributeValueMemberS)
			if !ok {
				return errors.New("invalid deadline index key")
			}
			if _, err := api.change(ctx, id.Value, nil); err != nil && !errors.Is(err, missing) {
				return err
			}
		}
	}
	return nil
}
