.PHONY: build-PanaahApi build-PanaahExpiry

build-PanaahApi:
	CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -tags 'lambda.norpc lambdaapi' -o "$(ARTIFACTS_DIR)/bootstrap" .

build-PanaahExpiry:
	CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -tags 'lambda.norpc lambdaexpiry' -o "$(ARTIFACTS_DIR)/bootstrap" .
