# Panaah

**The AWS demo is paused.** [Start locally](#start-locally) to [plan groups together](#plan-groups-together), explore the Delhi directory or run Midnight Replay.

Panaah helps a field volunteer check whether a shelter can take a whole group before they travel. The caretaker can hold places, verify arrival with a six-digit code, or withdraw an offer so the volunteer can find a backup.

**AWS × WeMakeDevs Winter Hacks prototype.** The **Delhi directory** contains 383 historical government records. **Demo shelters** uses ten fictional sites for requests, access checks and temporary holds. No shelter, government service or emergency dispatcher receives these requests.

[Project writeup and timed walkthrough](docs/submission.md) · [Architecture](#how-it-works) · [Test results](#verification)

![Volunteer searching for three places with step-free access near JLN Stadium](docs/desktop.webp)

[Mobile layout](docs/mobile.webp) · [Planner on mobile](docs/planner-mobile.webp) · [Directory on mobile](docs/directory-mobile.webp) · [Replay on mobile](docs/replay-mobile.webp)

## Start locally

Install Go 1.26+, Node.js 22.12+ with npm, Docker with Compose, Make and curl. The first build downloads dependencies and the DynamoDB Local image. No AWS credentials are required.

```sh
make start
```

Open [127.0.0.1:8080](http://127.0.0.1:8080). The Go process serves the production web build and API. Docker runs DynamoDB Local on `127.0.0.1:8123`. Both ports must be available. If you already built the frontend, `make run` skips the install and build. For frontend development, run `npm --prefix web run dev` in another terminal and keep both demo tabs on the same origin.

Press Ctrl+C to stop Go. `make stop` removes the demo database container and **clears its in-memory data**. If you recreate the database, restart Go so it can create the table.

### Troubleshooting

- **Port already allocated:** check `docker compose ps` and `ss -ltn` on Linux. A second checkout can try to bind another DynamoDB Local container to `8123`. Use one checkout for `make start`. To reuse a running database with a second checkout, build the frontend there with `make build`, then run `make -o db run` after stopping the first Go process.
- **The tabs show different shifts:** use the same browser profile, host and port in both tabs. Launch the caretaker from the volunteer's request. A reset changes the shift for that profile; reload other tabs to reconnect.
- **The example proposes fewer than 20 places:** existing requests or stale counts can change the result. Use a fresh browser profile, or choose **Demo mode → Reset demo shift** if you can discard the current simulation.

## Plan groups together

On a fresh shift, open [Plan groups](http://127.0.0.1:8080/?view=planner) under **Demo shelters**. Choose **Load example → Compare plans**. Three families need step-free access. Taking the nearest eligible shelter in entry order finds space for **11 of 20 people**. Planning all three together finds space for **20 of 20**.

| Group | Nearest first | Joint plan |
| --- | --- | --- |
| 3 at INA Metro | Seva Kendra | Shanti Hall, 952 m farther |
| 8 at AIIMS | Shanti Hall | Seva Kendra, 653 m closer |
| 9 at AIIMS | Unassigned | Shanti Hall |

Seva Kendra has exactly eight free places. Sending the first three there would leave only five. Shanti Hall has sixteen, enough for the groups of three and nine together. **These are simulated proposals.** Comparing leaves requests, holds and inventory unchanged.

![The volunteer compares proposed placements, longest trips and exclusions for the three families](docs/planner.webp)

- **Review one group.** Check distance, lost matches and exclusions. **Send request** asks the simulated caretaker for that group only. Only acceptance creates a ten-minute hold. Wait for the reply, then compare the remaining drafts again. **Review follow-up** lets you flag an unmatched group in the volunteer queue.
- **Try a change in availability.** Before sending, open the [Shanti Hall desk](http://127.0.0.1:8080/?role=J) in a second tab and update its free places to nine. Compare again and review group 1 at Garden Hall. Reduce [Garden Hall](http://127.0.0.1:8080/?role=B) from three to two. The old review is blocked. **Replan** moves group 1 to River House and still proposes places for all 20.
- **Use your own groups.** Add up to ten drafts of 1–20 people, starting from the finder filters. Drafts stay in memory in this tab and disappear on reload or reset. Check **My requests** before re-entering a group in another tab. After an interrupted send, choose **Retry safely** to recover the original result.

`make start` and `make run` default to `PANAAH_ADVICE=send`. Use `make start PANAAH_ADVICE=preview` for comparisons only or `PANAAH_ADVICE=off` to hide the planner. The Go process without a setting and the standalone SAM template default to `off`.

## Run Midnight Replay

Open [Midnight Replay](http://127.0.0.1:8080/?view=replay) in the volunteer workspace. Choose **Start replay**, then **Next event** to advance a fictional shift from 23:58 to 00:06 IST. The clock pauses between steps.

![A second family needs a backup after Garden Hall holds its last three places](docs/replay.webp)

1. Two families each request Garden Hall's last three places. A volunteer tries to approve a request. Cedar denies the action (403).
2. The caretaker approves the first request. A second approval finds no free places (409). The first hold remains intact.
3. The volunteer sends the second request to River House under the same case ID. Both caretakers verify arrival codes. Six simulated arrivals leave zero outstanding holds.

The event log shows each command's outcome. The two approvals run in sequence; `make race` tests simultaneous approvals separately. The DUSIB comparison is historical context only.

`POST /api/v1/replay` accepts a run UUID and step number. Step zero creates or resumes the run. The server chooses the command, actor and simulated time, then runs the same Cedar checks, inventory changes, deadlines and code verification as a manual handoff. Each replay has its own DynamoDB item scoped to the volunteer's shift. Retrying a step returns the latest committed state. Reloading in the same tab resumes it; **Restart** creates a new run. The manual shift keeps its own real-time deadlines.

## Explore the Delhi directory

Open the [Delhi directory](http://127.0.0.1:8080/?view=directory) or use the switch above **Find shelter**. Search by area, category or code, filter by district, or select a landmark under **Nearest to…**. Mapped records sort by straight-line distance. Records without usable locations remain searchable and sort last when a landmark is selected.

![Delhi shelter directory and clustered map](docs/directory.webp)

The snapshot covers 12–18 December 2026, retrieved on 19 December at 01:48 IST. The list shows the most recent night with any reports, 17 December. All 383 overnight counts were missing for 18 December. Select a record to see the seven dates, listed capacity, coordinate status and source. A missing count stays unknown. Try codes `128` and `129` to compare two Nehru Place records, or `254` to see a site without coordinates.

| Location checks | Records |
| --- | ---: |
| Reported coordinates accepted | 64 |
| Latitude and longitude corrected | 108 |
| Missing coordinates | 146 |
| Invalid coordinates | 54 |
| Withheld for location review | 11 |

**172 records appear on the map at 163 distinct points.** Numbered circles group nearby records; select a circle to zoom or separate overlapping pins. The other 211 records appear only in the list. The map is approximate. The snapshot includes different types of facilities, including seasonal sites, and cannot establish which shelters are open today.

## Try a handoff

1. Select **Demo shelters**. Keep the starting group of three near JLN Stadium. Select **Garden Hall → Request space → Send request**.
2. Click **Open caretaker view**. In the new tab, choose **Confirm 3 places** within 90 seconds. This commits all three places for ten minutes.
3. Go back to the volunteer tab to read the arrival code. Enter it in the caretaker tab and choose **Confirm arrival**. Check **Activity** for the timeline in Indian Standard Time.
4. Try **Withdraw offer** during another hold. The volunteer can choose a backup under the original request ID. With no matching site, **Flag for follow-up** keeps the group in the volunteer's queue. This is a local flag only.
5. **Demo mode → Reset demo shift → Start new shift** creates a fresh simulation. Reload any other open tabs to rejoin. A separate browser profile starts an independent simulation.

Availability goes stale after 15 minutes. The caretaker can renew it from **Shelter desk → Update availability**. Enter the number still free after excluding existing holds. A form opened before another change must be reopened to confirm the new count.

Reloading a request reopens the same case if the current role can still see it. The URL carries the case number; the API supplies the current state and shows a live arrival code only to the volunteer. If the case is unavailable, the tab returns to its queue. Reloading never resends a command.

## How it works

```mermaid
flowchart LR
  V[Volunteer tab] -->|Compare, request, cancel, follow up| G[Public HTTP API]
  C[Caretaker tab] -->|Update, decide, verify| G
  R[Midnight Replay] -->|Run ID and step| G
  G --> API[Go + Chi on Lambda]
  I[SigV4 client] --> A[IAM HTTP API] --> API
  API -->|Authorize command| P[Cedar policies]
  API -->|AWS SDK for Go v2| D[(DynamoDB)]
  S[EventBridge Scheduler] --> W[Expiry Lambda]
  W -->|Query ByDeadline, recheck and conditionally write| D
```

- **React, TypeScript, Tailwind and Leaflet:** the volunteer can filter by group size, family suitability, step-free access and landmark. The ranked list works if the map image fails. Distances and the dotted line are straight-line estimates. No road routing or GPS tracking is used.
- **Go + Chi:** `POST /api/v1/demo` issues a signed role token for the tab. An HTTP-only cookie connects tabs to one shift. `GET /api/v1/shift` returns a role-specific snapshot. Active tabs refresh every two seconds. `POST /api/v1/commands` takes an `Idempotency-Key`. An identical retry of a committed command returns its outcome with current state.
- **Cedar:** [handoff.cedar](api/handoff.cedar) limits caretaker commands to the assigned shelter. Acceptance also requires current, suitable inventory. Go checks the actual number free, request version and allowed state transition. The demo launcher lets the tester choose any role; it has no real operator authentication.
- **DynamoDB:** each shift fits in one versioned item. A conditional `PutItem` commits inventory, cases, event history and retry receipts together. On contention the API rereads consistently and checks the command again. This simple design caps each run at 60 cases or 500 recorded commands and serializes writes within it. A larger deployment would need a different data model.
- **Deadlines:** a local worker checks active shifts every three seconds. Shift refreshes and commands also expire overdue requests, including on first access after a server restart. Only the volunteer receives a live code. Five incorrect attempts release the hold. An admission consumes the held places; cancellation and expiry release them once.

### How the planner decides

The [Go solver](api/plan.go) considers only the ten fictional shelters. It keeps each group intact, enforces family and step-free requirements, and excludes checks aged 15 minutes or more. It subtracts outstanding pending demand from the free count for planning only. Free counts already exclude confirmed holds.

The solver uses subset dynamic programming, with `O(S × 3^G)` time and `O(2^G)` space for `S` shelters and `G` groups. It maximizes people, then groups, then minimizes person-metres and total check age. Ties use shelter IDs in draft order. The solver validates each result. If the 100 ms search budget runs out, the better of nearest-first and fewest-options-first appears as an approximate preview (`FEASIBLE_LIMIT`) with sending disabled.

`POST /api/v1/advice` reads one shift snapshot without writing. In `send` mode, each assigned `OPTIMAL` suggestion carries a short-lived HMAC-SHA256 signature covering the shift, volunteer role, draft ID, requirements, site, policy, revisions and review window. It expires within 30 seconds, or earlier at the next case deadline or inventory freshness boundary. For `askSuggested`, the [API](api/advice.go) checks the retry receipt first, then revalidates the suggestion on every conditional write attempt before applying the usual `ask` rules. A conflict requires another comparison and review.

## AWS deployment

[The SAM template](infra/template.yaml) packages the web app and Go API together in one Linux ARM64 Lambda, with a separate expiry Lambda. Both use `provided.al2023`. The local build uses DynamoDB Local, while the AWS stack provisions its own on-demand table.

- **Public demo → PanaahApi:** `PublicDemo=true` adds a dedicated API Gateway HTTP API with a default HTTPS stage. Only the configured gateway ID can reach the anonymous demo. React, maps and data share one origin with the API. The handler uses a secure HTTP-only cookie and a scoped role token. No AWS credentials go to the browser. The stage targets 10 requests per second with a burst of 30. Throttling is best effort and does not cap costs.
- **IAM gateway → PanaahApi:** the separate `/api/v1/{proxy+}` endpoint requires `AWS_IAM`. Clients sign requests with SigV4, retain the cookie, and send the demo role token in `X-Panaah-Token`. Shifts are partitioned by IAM identity and cookie, separately from public simulations.
- **EventBridge Scheduler → PanaahExpiry:** every minute the worker queries `ByDeadline`, a sparse DynamoDB index of manual shifts with pending deadlines. It rereads each due item consistently and uses the same conditional writes as the API. Index lag or a delayed invocation cannot extend an offer because commands check deadlines too. Replay items stay out of this index.
- **Storage and permissions:** the on-demand table has a `purgeAt` TTL set to 24 hours after each write. TTL deletion is asynchronous. Both functions can read and conditionally write table items. Only the worker can query the index. The template sets seven-day log retention.

### Verify the packages locally

Install AWS SAM CLI for `make sam-build`. The [runtime smoke test](infra/smoke.py) also needs Linux, Python with `boto3` and `PyYAML`, and `qemu-aarch64` on non-ARM64 machines. The test uses the compiled binaries from the SAM build. To reproduce the CLI environment with Python 3.12, run from the repository root:

```sh
python3.12 -m venv .local/sam
source .local/sam/bin/activate
python -m pip install 'aws-sam-cli==1.175.0' boto3 PyYAML requests
make sam-build  # lint template and compile both .aws-sam/build/*/bootstrap files
make sam-smoke  # rebuild, run both binaries and remove the temporary local table
```

Override `SAM`, `PYTHON` or `QEMU` with executable paths as needed. The test provides a loopback Lambda Runtime API stub, synthetic API Gateway events, dummy credentials and DynamoDB Local. It checks the packaged browser assets, gateway isolation, the 11/20 comparison, a reviewed send and retry, Cedar denial and scheduled expiry. These commands do not deploy resources.

### Publish and verify an authorized stack

Use a temporary, scoped AWS profile with permission to deploy the template and manage SAM artifacts. Check the account, credits and billing alerts first. `make deploy-public` creates or updates public, billable resources without an interactive change-set prompt. It defaults to stack `panaah-winter` in Mumbai (`ap-south-1`), profile `panaah`, and passes `PANAAH_ADVICE` as `AdviceMode` (default `send`). The template alone defaults to `PublicDemo=false` and `AdviceMode=off`.

```sh
make deploy-public
python3 infra/verify.py
```

The [cloud check](infra/verify.py) needs `boto3`, `requests` and a profile with stack read, API invoke and test-item read access. It exercises a disposable simulation, races two caretaker approvals and leaves a pending request. After the 90-second deadline and the next scheduler invocation, use the printed `--check-expiry` argument to verify the persisted transition directly in DynamoDB. The browser suite accepts `PANAAH_URL` set to the stack's `DemoUrl` output. Use one worker against the public rate limit:

```sh
PANAAH_URL="${DEMO_URL:?Set DEMO_URL to the active stack DemoUrl}" CHROME_BIN=/usr/bin/google-chrome npm --prefix web test -- --workers=1 --timeout=60000
```

To remove a demo you own, delete its CloudFormation stack. This removes its public endpoint, schedule, functions, logs and **all simulated shifts**. SAM's shared deployment bucket and packaged artifacts are separate; review those before removing anything shared by other stacks.

```sh
aws cloudformation delete-stack --stack-name panaah-winter --profile panaah --region ap-south-1
aws cloudformation wait stack-delete-complete --stack-name panaah-winter --profile panaah --region ap-south-1
```

## Verification

```sh
make test       # go vet and race-enabled unit and DynamoDB Local tests
make race       # ten rounds of twenty simultaneous approvals
make benchmark  # synthetic Go matching only; excludes HTTP and storage
make benchmark-plan  # solver correctness, synthetic comparisons and allocations
make data-test  # offline Python parser and directory checks; requires beautifulsoup4
```

For the full browser suite, keep the app running in `send` mode. Use `CHROME_BIN=/usr/bin/google-chrome make browser` if Chrome is installed there. Otherwise install Playwright Chromium with `npm --prefix web exec -- playwright install chromium` and run `make browser`.

Local checks on Linux with Go 1.27.1, Node 22.22.2 and DynamoDB Local 3.3.2:

| Check | Observed result |
| --- | --- |
| 20 concurrent approvals for the same three places | 1 hold, 19 conflicts and 0 free places in each of 10 rounds. Retrying the winning approval preserved the count. |
| Deadline boundary | Arrival succeeded one second before expiry and failed at and after expiry. A late caretaker reply also failed. |
| Chrome / Playwright | All 21 scenarios passed, including eight planner scenarios, authorized case recovery after reload, and access to browser dependency notices. |
| Planner contention | Ten concurrent identical retries produced one pending case. With distinct keys, one send succeeded. An intervening manual request, inventory edit or expiry blocked the old suggestion. |
| Replay concurrency | Twelve simultaneous attempts to create the same run and twelve retries of the same approval produced one run and one three-place hold. |
| SAM CLI 1.175.0 and QEMU 10.2.1 | Template lint, both ARM64 builds and the local bootstrap smoke test passed. |
| Python directory checks | Four tests passed, covering missing values, malformed tables, coordinate checks, contact exclusion and the saved snapshot. |

### Local planner measurements

`make benchmark-plan` runs the [reproducible fixtures](api/plan_test.go). The exact solver agreed with independent exhaustive enumeration on **100** five-group, three-site cases. On 20 synthetic ten-group, ten-site cases (seeds 19–38), it proposed space for more people than nearest-first in **17**, tied in **3**, and beat fewest-options-first in **2**. The example above also reaches 20 using fewest-options-first.

There are trade-offs. Across those 200 drafts, 25 gained a match and seven lost one compared with nearest-first. Four of the seven required step-free access. Among the 143 groups matched by both, the median distance change was zero and the largest increase was 6,110 m. Distances are straight-line estimates. The planner has no travel-time limit, and these comparisons provide no evidence of actual admissions.

On Linux amd64, Intel Core i5-13500H, Go 1.27.1, `-cpu=1` (solver SHA-256 prefix `15949db34a93`), 200 warm solves had a **0.97 ms p95** with zero cutoffs. Five benchmark runs measured 0.317–0.327 ms per solve on seed 19 and 6.54–6.65 ms on a dense all-eligible fixture, each with four allocations totaling 128 KiB per solve. These timings exclude input generation, HTTP, DynamoDB and Lambda startup.

### AWS checks · 19 December 2026 IST

These checks cover the release before group planning. The new planner has been verified locally, including the packaged ARM64 Lambda. The AWS demo remains paused.

The `panaah-winter` stack reached `CREATE_COMPLETE` in Mumbai (`ap-south-1`). All 11 Playwright scenarios passed against its public HTTPS endpoint. The deployed HTML, JavaScript, CSS, map images, directory and logo matched the local release byte for byte.

The separate IAM gateway denied an unsigned launch and accepted a SigV4 request. The public API denied a volunteer's approval, awarded exactly one of two competing approvals, preserved the count on retry and accepted the simulated arrival. A separate request went unanswered. A direct DynamoDB read confirmed that the scheduled worker reopened it and cleared the deadline without a browser or API read triggering expiry. DynamoDB reported an active deadline index and enabled TTL. CloudWatch log retention is seven days.

Mobile checks used browser viewports. No physical phone, participating shelter or field outcome has been verified.

## Reproduce the data import

The app uses the included [directory snapshot](web/public/directory.json) and map images. Python and network access to DUSIB are only needed to refresh the directory. In a Python virtual environment:

```sh
python -m pip install -r data/requirements.txt
python data/import_directory.py --cache .local/profiles-new --output .local/candidate.json
```

Use a fresh cache directory for each new snapshot. Reuse it only to resume the same run. This command downloads the rolling table and one public detail page per code. It retains only approved fields. If the record count changes, inspect the report before setting `--expected`. Review new coordinates, dates, counts and exclusions before replacing `web/public/directory.json`, updating the snapshot assertions and rebuilding. The rolling source may no longer contain the same nights.

The importer checks latitude 28.40–28.89 and longitude 76.83–77.36, swapping fields only when that places the point within these bounds. For the bundled data, five pins fell outside the [reference Delhi boundary](https://github.com/udit-001/india-maps-data) and six appeared inconsistent with their listed district or locality. The [review list](data/import_directory.py) withholds these codes pending confirmation. To regenerate the wider basemap, run `python data/render_city.py .local/tiles-z12`.

## Sources and credits

- **Historical context:** the [DUSIB occupancy report](https://delhishelterboard.in/occupancy-report/) listed 67 occupants for 50 places at Nehru Place site 128 and 16 for 50 at site 129 on 17 December 2026. The report rolls forward. **Demo mode** shows this dated comparison separately from simulated inventory. [The Python audit](feasibility/check_report.py) reads a saved report or the current page with `beautifulsoup4`. It preserves missing counts as unknown.
- **Map:** [OpenFreeMap](https://openfreemap.org/), [© OpenMapTiles](https://openmaptiles.org/) and data from [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) under ODbL. The bundled WebP images use OpenFreeMap planet `20261214_190122_pt`: zoom 12 (x 2920–2929, y 1703–1712) and zoom 13 (x 5851–5856, y 3414–3419). [Leaflet.markercluster](https://github.com/Leaflet/Leaflet.markercluster) groups records on the map.
- **Browser notices:** **Demo mode → Third-party licenses** opens the bundled notices. [The build script](web/notices.mjs) collects the license texts from the installed packages on each build and development server start.
- **Interface:** [Inter](https://rsms.me/inter/) via Fontsource, [Lucide](https://lucide.dev/) icons and custom SVG shelter illustrations.
- **AI assistance:** OpenCode with GPT-6.3 Astra assisted with research, planning, interface and backend implementation, verification and documentation.
