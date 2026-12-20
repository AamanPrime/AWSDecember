.PHONY: start db build run test race benchmark benchmark-plan browser data-test stop sam-build sam-check sam-smoke deploy-public

SAM ?= sam
PYTHON ?= python3
PROFILE ?= panaah
REGION ?= ap-south-1
STACK ?= panaah-winter
PANAAH_ADVICE ?= send
TEAM_ACCOUNTS ?= false

start: build run

build:
	npm --prefix web ci --no-audit --no-fund
	npm --prefix web run build

db:
	docker compose up -d db
	@curl --retry 12 --retry-delay 1 --retry-all-errors --silent --show-error --output /dev/null http://127.0.0.1:8123/

run: db
	docker compose up -d teams
	@curl --retry 12 --retry-delay 1 --retry-all-errors --silent --show-error --output /dev/null http://127.0.0.1:8124/
	cd api && TEAM_ENDPOINT=http://127.0.0.1:8124 PANAAH_ADVICE="$(PANAAH_ADVICE)" go run .

test: db
	cd api && go vet ./...
	cd api && DYNAMODB_ENDPOINT=http://127.0.0.1:8123 go test -race -count=1 ./...

race: db
	cd api && DYNAMODB_ENDPOINT=http://127.0.0.1:8123 go test -race -count=10 -v -run '^TestConcurrentHolds$$'

benchmark:
	cd api && go test -run '^$$' -bench '^BenchmarkMatch$$' -benchmem -count=5

benchmark-plan:
	cd api && go test -count=1 -cpu=1 -v -run '^TestPlan'
	cd api && go test -cpu=1 -run '^$$' -bench '^BenchmarkPlan$$' -benchmem -count=5

browser:
	npm --prefix web test

data-test:
	$(PYTHON) -m unittest -v data.test_directory

sam-check:
	SAM_CLI_TELEMETRY=0 AWS_EC2_METADATA_DISABLED=true $(SAM) validate --lint --region ap-south-1 --template-file infra/template.yaml

sam-build: sam-check build
	SAM_CLI_TELEMETRY=0 AWS_EC2_METADATA_DISABLED=true $(SAM) build --region ap-south-1 --template-file infra/template.yaml
	@$(PYTHON) -c 'from pathlib import Path; import sys; oversized=[str(f) for f in Path("web/dist").rglob("*") if f.is_file() and f.stat().st_size > 4600000]; sys.exit("Too large for a buffered Lambda response: "+str(oversized) if oversized else 0)'
	cp -R web/dist .aws-sam/build/PanaahApi/web

sam-smoke: db sam-build
	$(PYTHON) infra/smoke.py

deploy-public: sam-smoke
	SAM_CLI_TELEMETRY=0 AWS_EC2_METADATA_DISABLED=true $(SAM) deploy --template-file .aws-sam/build/template.yaml --profile $(PROFILE) --region $(REGION) --stack-name $(STACK) --resolve-s3 --s3-prefix $(STACK) --capabilities CAPABILITY_IAM --parameter-overrides PublicDemo=true AdviceMode="$(PANAAH_ADVICE)" TeamAccounts="$(TEAM_ACCOUNTS)" --no-fail-on-empty-changeset --no-confirm-changeset

stop:
	docker compose down
