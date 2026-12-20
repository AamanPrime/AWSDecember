package main

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"time"

	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

const demandKey = "ops:incoming:v1"

type inbound struct {
	Code  string
	Size  int
	Until int64
}

func (a *server) demand(ctx context.Context) (*Shift, error) {
	d, err := a.db.load(ctx, demandKey)
	if errors.Is(err, missing) {
		d = &Shift{}
		err = nil
	}
	if err != nil {
		return nil, err
	}
	if d.Demand == nil {
		d.Demand = map[string]inbound{}
	}
	now := a.now()
	for k, v := range d.Demand {
		if v.Until <= now {
			delete(d.Demand, k)
		}
	}
	return d, nil
}

func (a *server) planningReport(ctx context.Context) (*report, error) {
	data, err := a.latest(ctx)
	if err != nil {
		return nil, err
	}
	d, err := a.demand(ctx)
	if err != nil {
		return nil, err
	}
	sums := map[string]int{}
	data.DemandVersion = d.Version
	for _, v := range d.Demand {
		sums[v.Code] += v.Size
	}
	for i := range data.Sites {
		s := &data.Sites[i]
		s.Incoming = sums[s.Code]
	}
	return data, nil
}

// Re-read both revisions on contention. No coordinates or user names in the shared item.
func (a *server) coordinate(ctx context.Context, key, auth string, cmd journeyCommand, site *shelter) (*Shift, string, *Problem, error) {
	store := a.db
	if split, ok := store.(splitStore); ok {
		store = split.teams
	}
	db, ok := store.(ddb)
	if !ok {
		return nil, "", nil, errors.New("transaction store required")
	}
	for attempt := 1; attempt <= 12; attempt++ {
		s, err := db.load(ctx, key)
		if err != nil {
			return nil, "", nil, err
		}
		now := a.now()
		role, user, valid := s.identity(auth, now)
		if !valid || role != "volunteer" || s.Team == nil || s.Replay != nil {
			return nil, "", &Problem{403, "Volunteer access required."}, nil
		}
		d, err := a.demand(ctx)
		if err != nil {
			return nil, "", nil, err
		}
		id := fmt.Sprintf("%x", sha256.Sum256([]byte(key+"\x00"+user+"\x00"+cmd.ID)))
		before := ""
		for _, j := range s.Journeys {
			if j.Owner == user && j.ID == cmd.ID {
				before = j.State
			}
		}
		if issue := s.record(user, cmd, now, site); issue != nil {
			return nil, "", issue, nil
		}
		if before != "" && (cmd.State == "planned" || before == cmd.State) {
			return s, user, nil, nil
		}
		delete(d.Demand, id)
		for _, j := range s.Journeys {
			if j.Owner != user || j.ID != cmd.ID {
				continue
			}
			if j.State == "planned" || j.State == "travelling" || j.State == "arrived" {
				if j.State == "planned" || j.State == "travelling" {
					left := 0
					if site != nil && site.Free != nil && site.located() && site.Purpose == j.Purpose {
						left = *site.Free
					}
					for _, v := range d.Demand {
						if v.Code == j.Code {
							left -= v.Size
						}
					}
					if left < j.Size {
						return nil, "", conflict("Incoming groups or a new report changed the plan. Check alternatives."), nil
					}
				}
				d.Demand[id] = inbound{j.Code, j.Size, now + 7200}
			}
		}
		var items []types.TransactWriteItem
		for _, entry := range []struct {
			k string
			s *Shift
		}{{key, s}, {demandKey, d}} {
			p, e := db.prepare(entry.k, entry.s)
			if e != nil {
				return nil, "", nil, e
			}
			items = append(items, types.TransactWriteItem{Put: &types.Put{TableName: p.TableName, Item: p.Item, ConditionExpression: p.ConditionExpression, ExpressionAttributeValues: p.ExpressionAttributeValues}})
		}
		_, err = db.client.TransactWriteItems(ctx, &dynamodb.TransactWriteItemsInput{TransactItems: items})
		var race *types.TransactionCanceledException
		if !errors.As(err, &race) {
			return s, user, nil, err
		}
		select {
		case <-ctx.Done():
			return nil, "", nil, ctx.Err()
		case <-time.After(time.Duration(attempt*10) * time.Millisecond):
		}
	}
	return nil, "", nil, stale
}
