package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

// A demo shift is a bounded aggregate. A single conditional write commits
// inventory, cases, audit history and retry receipts together.
type store interface {
	load(context.Context, string) (*Shift, error)
	save(context.Context, string, *Shift) error
}

// Keep local accounts on disk without retaining anonymous demo shifts.
type splitStore struct{ demo, teams store }

func (db splitStore) load(ctx context.Context, id string) (*Shift, error) {
	if strings.HasPrefix(id, "team:") || strings.HasPrefix(id, "ops:") {
		return db.teams.load(ctx, id)
	}
	return db.demo.load(ctx, id)
}

func (db splitStore) save(ctx context.Context, id string, s *Shift) error {
	if strings.HasPrefix(id, "team:") || strings.HasPrefix(id, "ops:") {
		return db.teams.save(ctx, id, s)
	}
	return db.demo.save(ctx, id, s)
}

var stale = errors.New("concurrent change")
var missing = errors.New("unknown shift")

type ddb struct {
	client *dynamodb.Client
	name   string
}

const table = "PanaahShifts"

func database(ctx context.Context, endpoint string) (ddb, error) {
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme != "http" || u.Hostname() != "127.0.0.1" {
		return ddb{}, errors.New("DynamoDB Local endpoint must use http://127.0.0.1")
	}
	cfg, err := config.LoadDefaultConfig(ctx, config.WithRegion("ap-south-1"),
		config.WithCredentialsProvider(credentials.NewStaticCredentialsProvider("local", "local", "")))
	if err != nil {
		return ddb{}, err
	}
	d := ddb{dynamodb.NewFromConfig(cfg, func(o *dynamodb.Options) { o.BaseEndpoint = &endpoint }), table}
	_, err = d.client.CreateTable(ctx, &dynamodb.CreateTableInput{
		TableName: aws.String(table), BillingMode: types.BillingModePayPerRequest,
		AttributeDefinitions: []types.AttributeDefinition{{AttributeName: aws.String("id"), AttributeType: types.ScalarAttributeTypeS}},
		KeySchema:            []types.KeySchemaElement{{AttributeName: aws.String("id"), KeyType: types.KeyTypeHash}},
	})
	var exists *types.ResourceInUseException
	if err != nil && !errors.As(err, &exists) {
		return ddb{}, err
	}
	return d, nil
}
func pk(id string) map[string]types.AttributeValue {
	return map[string]types.AttributeValue{"id": &types.AttributeValueMemberS{Value: id}}
}

// DynamoDB Local accepts TTL configuration but does not reliably reap items.
// Only the temporary Google coordinate document is eligible here.
func (d ddb) expireLocalGeocodes(ctx context.Context) {
	tick := time.NewTicker(time.Hour)
	defer tick.Stop()
	for {
		_, err := d.client.DeleteItem(ctx, &dynamodb.DeleteItemInput{
			TableName: &d.name, Key: pk("ops:google:coordinates:v1"),
			ConditionExpression: aws.String("purgeAt <= :now"),
			ExpressionAttributeValues: map[string]types.AttributeValue{
				":now": &types.AttributeValueMemberN{Value: strconv.FormatInt(clock(), 10)},
			},
		})
		var unchanged *types.ConditionalCheckFailedException
		if err != nil && !errors.As(err, &unchanged) && ctx.Err() == nil {
			log.Printf("Local geocode cache cleanup: %v", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}
func (d ddb) load(ctx context.Context, id string) (*Shift, error) {
	res, err := d.client.GetItem(ctx, &dynamodb.GetItemInput{TableName: aws.String(d.name), Key: pk(id), ConsistentRead: aws.Bool(true)})
	if err != nil {
		return nil, err
	}
	b, ok := res.Item["data"].(*types.AttributeValueMemberB)
	if !ok {
		return nil, missing
	}
	var s Shift
	err = json.Unmarshal(b.Value, &s)
	return &s, err
}
func (d ddb) save(ctx context.Context, id string, s *Shift) error {
	input, err := d.prepare(id, s)
	if err != nil {
		return err
	}
	_, err = d.client.PutItem(ctx, input)
	var cond *types.ConditionalCheckFailedException
	if errors.As(err, &cond) {
		return stale
	}
	return err
}
func (d ddb) prepare(id string, s *Shift) (*dynamodb.PutItemInput, error) {
	s.Version++
	data, err := json.Marshal(s)
	if err != nil {
		return nil, err
	}
	if len(data) > 390000 {
		return nil, fmt.Errorf("shift exceeds storage limit")
	}
	item := pk(id)
	item["data"] = &types.AttributeValueMemberB{Value: data}
	item["revision"] = &types.AttributeValueMemberN{Value: strconv.Itoa(s.Version)}
	if s.Team == nil && !strings.HasPrefix(id, "ops:") {
		item["purgeAt"] = &types.AttributeValueMemberN{Value: strconv.FormatInt(clock()+86400, 10)}
	}
	// Sparse index: only shifts with an active deadline need a scheduled check.
	// A replay uses its own clock and must never enter this index.
	if s.Replay == nil {
		var due int64
		for _, c := range s.Cases {
			if c.Until > 0 && (due == 0 || c.Until < due) {
				due = c.Until
			}
		}
		if due > 0 {
			item["queue"] = &types.AttributeValueMemberS{Value: "active"}
			item["due"] = &types.AttributeValueMemberN{Value: strconv.FormatInt(due, 10)}
		}
	}
	input := &dynamodb.PutItemInput{TableName: aws.String(d.name), Item: item, ConditionExpression: aws.String("attribute_not_exists(id)")}
	if s.Version > 1 {
		input.ConditionExpression = aws.String("revision = :previous")
		input.ExpressionAttributeValues = map[string]types.AttributeValue{":previous": &types.AttributeValueMemberN{Value: strconv.Itoa(s.Version - 1)}}
	}
	return input, nil
}

type server struct {
	fetchReport func(context.Context) (*report, error)
	db          store
	mode        string
	hosted      bool
	public      bool
	active      sync.Map
	now         func() int64
}

// Recheck deadlines on every read and command, including after a restart.
func (a *server) change(ctx context.Context, id string, apply func(*Shift, int64) bool) (*Shift, error) {
	for i := 0; i < 48; i++ {
		s, err := a.db.load(ctx, id)
		if err != nil {
			return nil, err
		}
		now := a.now()
		dirty := s.Replay == nil && s.expire(now)
		if apply != nil && apply(s, now) {
			dirty = true
		}
		if !dirty {
			return s, nil
		}
		err = a.db.save(ctx, id, s)
		if !errors.Is(err, stale) {
			return s, err
		}
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(time.Duration(1+i) * time.Millisecond):
		}
	}
	return nil, stale
}
func (a *server) worker(ctx context.Context) {
	ticker := time.NewTicker(3 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			a.active.Range(func(k, v any) bool {
				if a.now()-v.(int64) > 660 {
					a.active.Delete(k)
					return true
				}
				_, _ = a.change(ctx, k.(string), nil)
				return true
			})
		}
	}
}
