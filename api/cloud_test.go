package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"

	"github.com/aws/aws-lambda-go/events"
	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
)

// Use a disposable local table to exercise the cloud schema without requiring
// an AWS account or modifying the table used by the running browser demo.
func indexedTable(t *testing.T) ddb {
	t.Helper()
	endpoint := os.Getenv("DYNAMODB_ENDPOINT")
	if endpoint == "" {
		t.Skip("set DYNAMODB_ENDPOINT for DynamoDB Local")
	}
	ctx := context.Background()
	db, err := database(ctx, endpoint)
	if err != nil {
		t.Fatal(err)
	}
	db.name = "PanaahTest" + randomID()[:12]
	_, err = db.client.CreateTable(ctx, &dynamodb.CreateTableInput{
		TableName: &db.name, BillingMode: types.BillingModePayPerRequest,
		AttributeDefinitions: []types.AttributeDefinition{
			{AttributeName: aws.String("id"), AttributeType: types.ScalarAttributeTypeS},
			{AttributeName: aws.String("queue"), AttributeType: types.ScalarAttributeTypeS},
			{AttributeName: aws.String("due"), AttributeType: types.ScalarAttributeTypeN},
		},
		KeySchema: []types.KeySchemaElement{{AttributeName: aws.String("id"), KeyType: types.KeyTypeHash}},
		GlobalSecondaryIndexes: []types.GlobalSecondaryIndex{{
			IndexName: aws.String("ByDeadline"),
			KeySchema: []types.KeySchemaElement{
				{AttributeName: aws.String("queue"), KeyType: types.KeyTypeHash},
				{AttributeName: aws.String("due"), KeyType: types.KeyTypeRange},
			},
			Projection: &types.Projection{ProjectionType: types.ProjectionTypeKeysOnly},
		}},
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := db.client.DeleteTable(ctx, &dynamodb.DeleteTableInput{TableName: &db.name}); err != nil {
			t.Error(err)
		}
	})
	return db
}

func TestScheduledExpiry(t *testing.T) {
	db := indexedTable(t)
	ctx := context.Background()
	id := randomID()
	s := seed(start)
	for _, site := range []string{"B", "C"} {
		cid, p := s.apply("volunteer", Command{Action: "ask", Site: site, Need: family}, start)
		if p != nil {
			t.Fatal(p)
		}
		if site == "B" {
			if _, p = s.apply("B", Command{Action: "accept", ID: cid, Version: 1}, start); p != nil {
				t.Fatal(p)
			}
		}
	}
	if err := db.save(ctx, id, s); err != nil {
		t.Fatal(err)
	}
	for _, check := range []struct {
		offset              int64
		version, free, held int
	}{{89, 1, 0, 3}, {90, 2, 0, 3}, {599, 2, 0, 3}, {600, 3, 3, 0}, {601, 3, 3, 0}} {
		err := sweep(ctx, db, func() int64 { return start + check.offset })
		if err != nil {
			t.Fatal(err)
		}
		got, err := db.load(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		b := got.Sites["B"]
		if got.Version != check.version || b.Free != check.free || b.Held != check.held {
			t.Fatal(check, got.Version, b)
		}
	}
}

func TestGatewayReplay(t *testing.T) {
	t.Setenv("PANAAH_ADVICE", "preview")
	db := indexedTable(t)
	ctx := context.Background()
	invoke := gateway(db, "")
	arn := "arn:aws:iam::123456789012:user/tester"
	var cookie, roleToken string
	call := func(user, path, body string, want int) events.APIGatewayV2HTTPResponse {
		t.Helper()
		method := "POST"
		if body == "" {
			method = "GET"
		}
		route, query, _ := strings.Cut("/api/v1/"+path, "?")
		event := events.APIGatewayV2HTTPRequest{
			Version: "2.0", RawPath: route, RawQueryString: query, Body: body,
			Headers:        map[string]string{"content-type": "application/json", "x-panaah-token": roleToken, "idempotency-key": randomID()},
			RequestContext: events.APIGatewayV2HTTPRequestContext{DomainName: "test.example", HTTP: events.APIGatewayV2HTTPRequestContextHTTPDescription{Method: method, Path: route}},
		}
		if user != "" {
			event.RequestContext.Authorizer = &events.APIGatewayV2HTTPRequestContextAuthorizerDescription{
				IAM: &events.APIGatewayV2HTTPRequestContextAuthorizerIAMDescription{UserARN: user},
			}
		}
		if cookie != "" {
			event.Cookies = []string{cookie}
		}
		resp, err := invoke(ctx, event)
		if err != nil || resp.StatusCode != want {
			t.Fatalf("%s: got %d (%s), want %d: %v", path, resp.StatusCode, resp.Body, want, err)
		}
		return resp
	}
	call("", "demo?role=volunteer", "{}", 403)
	launch := func(role string) {
		resp := call(arn, "demo?role="+role, "{}", 200)
		if len(resp.Cookies) != 1 || !strings.Contains(resp.Cookies[0], "Secure") {
			t.Fatal("expected secure cookie")
		}
		cookie, _, _ = strings.Cut(resp.Cookies[0], ";")
		var result struct{ Token string }
		if err := json.Unmarshal([]byte(resp.Body), &result); err != nil {
			t.Fatal(err)
		}
		roleToken = result.Token
	}
	launch("volunteer")
	call(arn+"2", "shift", "", 401)
	call(arn+"2", "advice", planBody, 401)
	call(arn, "advice", planBody, 200)
	call(arn, "commands", `{"action":"ask","origin":"stadium","site":"B","family":true,"size":3,"access":true}`, 200)
	call(arn, "commands", `{"action":"accept","id":"PN-001","version":1}`, 403)
	body := func(step int) string {
		return fmt.Sprintf(`{"run":"04ae91ca-5286-4c11-b507-e631aa79a260","step":%d}`, step)
	}
	launch("B")
	call(arn, "advice", planBody, 403)
	call(arn, "replay", body(0), 403)
	launch("volunteer")
	call(arn, "replay", `{"run":"invalid","step":0,"role":"B"}`, 400)
	call(arn, "replay", body(0), 200)
	call(arn, "replay", body(2), 409)
	var frame struct {
		ReplayState
		Version int
		Sites   map[string]Site
		Cases   map[string]Case
	}
	for i, status := range []int{200, 200, 403, 200, 409, 200, 200, 200, 200} {
		step := i + 1
		resp := call(arn, "replay", body(step), 200)
		if err := json.Unmarshal([]byte(resp.Body), &frame); err != nil {
			t.Fatal(err)
		}
		if frame.Version != step+1 || len(frame.Events) != step || frame.Events[i].Status != status || strings.Contains(resp.Body, `"code"`) {
			t.Fatalf("invalid replay frame %d: %s", step, resp.Body)
		}
		if step == 4 {
			if frame.Sites["B"].Held != 3 {
				t.Fatal(frame)
			}
			// The real-time sweep must ignore a paused simulation.
			if err := sweep(ctx, db, func() int64 { return replayStart + 7200 }); err != nil {
				t.Fatal(err)
			}
			if retry := call(arn, "replay", body(step), 200); retry.Body != resp.Body {
				t.Fatal("step was applied twice or expired")
			}
		}
	}
	if frame.Cases["PN-001"].State != "ADMITTED" || frame.Cases["PN-002"].State != "ADMITTED" || frame.Sites["B"].Free != 0 || frame.Sites["C"].Free != 3 || frame.Sites["C"].Held != 0 {
		t.Fatal(frame)
	}
	if strings.Contains(call(arn, "shift", "", 200).Body, "PN-002") {
		t.Fatal("replay leaked into manual shift")
	}
}

func TestConcurrentReplayRetries(t *testing.T) {
	db := indexedTable(t)
	ctx := context.Background()
	id := randomID()
	owner := seed(clock())
	if err := db.save(ctx, id, owner); err != nil {
		t.Fatal(err)
	}
	handler := (&server{db: db, now: clock}).handler()
	const run = "a9ce7055-ea83-4395-95f2-594ed659be71"
	post := func(step int) {
		body := fmt.Sprintf(`{"run":"%s","step":%d}`, run, step)
		req := httptest.NewRequest("POST", "/api/v1/replay", strings.NewReader(body))
		req.AddCookie(&http.Cookie{Name: "shift", Value: id})
		req.Header.Set("Authorization", "Bearer "+token(owner, "volunteer"))
		req.Header.Set("Content-Type", "application/json")
		resp := httptest.NewRecorder()
		handler.ServeHTTP(resp, req)
		var frame struct {
			ReplayState
			Version int
		}
		if resp.Code != 200 || json.Unmarshal(resp.Body.Bytes(), &frame) != nil ||
			frame.Version != step+1 || len(frame.Events) != step {
			t.Errorf("step %d: status %d, revision %d, events %d", step, resp.Code, frame.Version, len(frame.Events))
		}
	}
	// Race creation and the first hold, including the missing-item path.
	for step := 0; step <= 4; step++ {
		if step > 0 && step < 4 {
			post(step)
			continue
		}
		var group sync.WaitGroup
		for range 12 {
			group.Go(func() { post(step) })
		}
		group.Wait()
	}
	s, err := db.load(ctx, "replay:"+id+":"+run)
	if err != nil {
		t.Fatal(err)
	}
	if s.Version != 5 || s.Sites["B"].Held != 3 || s.Sites["B"].Free != 0 || s.Cases["PN-002"].State != "PENDING" {
		t.Fatal("repeated step changed the first hold or advanced the second case")
	}
}
