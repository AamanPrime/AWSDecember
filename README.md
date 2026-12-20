# Panaah

[![Panaah checks](https://github.com/AamanPrime/AWSDecember/actions/workflows/checks.yml/badge.svg?branch=main)](https://github.com/AamanPrime/AWSDecember/actions/workflows/checks.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-08755f)](LICENSE)

**Keeping families together on Delhi’s coldest nights**

**[Open Panaah on AWS](https://tu6p5540n7.execute-api.ap-south-1.amazonaws.com/)** or [start locally](#start-locally) to search Delhi shelters, plan routes for whole groups and record volunteer outcomes.

[Watch the 2:56 demo](https://www.youtube.com/watch?v=vObzeg3UrD0) · [Read the one-page PDF](docs/Panaah-Submission.pdf) · [Project summary](docs/Panaah-Submission.md) · [Architecture](#how-it-works) · [Verification](#verification)

In a controlled simulation, nearest-first planning matched 11 of 20 people. Panaah matched all 20 using the same two shelters and keeping each family together. [See how the planner made that choice](#plan-groups-together).

Panaah reads the [DUSIB occupancy report](https://delhishelterboard.in/occupancy-report/) on demand. Estimates are tied to a published day or night. Confirm admission and accessibility locally before travel. A planned arrival sends nothing to a shelter and reserves no places.

[![Panaah’s shelter finder showing suitable shelters near AIIMS, estimated space and a clustered map of Delhi](docs/field-finder.webp)](https://tu6p5540n7.execute-api.ap-south-1.amazonaws.com/)

### From search to arrival on a phone

| Search in Hindi | Compare destinations | Review an arrival |
| :---: | :---: | :---: |
| [![Hindi finder with a family of four starting at AIIMS](docs/field-hindi.webp)](docs/field-hindi.webp) | [![Two groups leaving from AIIMS and Nehru Place with separate proposed shelters](docs/field-routes.webp)](docs/field-routes.webp) | [![Arrival review for four people showing the group category, access needs and sign-in prompt](docs/field-review.webp)](docs/field-review.webp) |

These screenshots show the deployed app using the 19 December 2026 night report. [View district insights](docs/field-insights.webp) or [open the Simulation Lab](https://tu6p5540n7.execute-api.ap-south-1.amazonaws.com/?lab=1) to try fictional shelter handoffs.

## Start locally

Install Go 1.26+, Node.js 22.12+ with npm, Python 3 with pip, Docker with Compose, Make and curl. Activate a virtual environment if needed. The local API runs the parser with `python3`. No AWS credentials are required.

```sh
python3 -m pip install beautifulsoup4==4.14.3
make start
```

Open [127.0.0.1:8080](http://127.0.0.1:8080). The Go process serves the production web build and API. Docker runs two DynamoDB Local instances on loopback: `8123` for anonymous shifts and replays, `8124` for persistent teams. All three ports must be available. If you already built the frontend, `make run` skips the install and build. For frontend development, run `npm --prefix web run dev` in another terminal and keep both demo tabs on the same origin.

Press Ctrl+C to stop Go. `make stop` removes both containers and clears anonymous simulations. Accounts, team journeys, the shared report and geography persist in the `team-data` Docker volume. Removing that volume deletes all these records.

## Field operations

- **Find:** search all 383 records by code, district, purpose or area. Try `एम्स` or select हिन्दी and apply `एम्स से चार लोग परिवार`. Voice recognition and playback depend on browser support and may use a browser provider's online service. GPS is optional. A group comparison sends origins to Panaah; journeys store no GPS or beneficiary names.
- **Plan arrival:** from Find or Plan, review the group size, type and step-free access needs before confirming. The group type must match the shelter’s listed purpose. **Find alternatives** searches with the edited details without logging a journey. Confirming a plan does not reserve space.
- **Availability:** use the most recent period with at least one count across the report, preferring night on the same date. Never silently carry older counts into an empty cell. A reported zero is valid. Estimated space is `max(0, capacity − occupancy)`; missing occupancy uses `floor(capacity / 4)`. Unknown capacity stays unknown. Fetch time is distinct from the reporting period; physical measurement time is unknown.
- **Winter emergency:** use GPS or a landmark to see up to three suitable reported locations. Expand area leads to investigate approximate locations separately. These never become automatic destinations. [Open-Meteo](https://open-meteo.com/) supplies central Delhi conditions with a 15-minute process cache. Temperature ≤5°C, visibility below 1 km or a fog code prioritizes shorter trips in 2 km bands. This heuristic is local to emergency search. Check [IMD](https://mausam.imd.gov.in/) for official warnings.
- **Plan:** enter up to ten groups of 1–20 people. The server interleaves each group's eligible sites, preferring reported counts and then nearer sites, to shortlist up to ten. Only reported positions with matching purpose and sufficient planning space qualify. Step-free access is unverified. Within the shortlist the solver maximizes people, then groups, then minimizes people relying on assumptions and total person-distance. It compares nearest-first with exact allocation under a 250 ms cutoff. Backups are individual alternatives; exclude a site and compare again to check the entire plan. The hypothetical 0–50% overflow scenario defaults to 25% extra capacity and disables arrival logging. Its budget is `max(0, capacity + floor(capacity × extra/100) − occupied − incoming)`; missing counts imply `capacity − floor(capacity/4)` occupants.
- **Travel:** distances in rankings are straight-line. On a reported shelter's detail page, choose walking or driving and explicitly share the origin to request a road estimate from [OSRM via FOSSGIS](https://routing.openstreetmap.de/) using © OpenStreetMap contributors. No live traffic. The public service is intended for light use; the server limits calls to one per second per process. Arrange production routing capacity before scaling. Google Maps links send the chosen origin and destination to Google when opened.
- **Journeys:** guests who select **Plan arrival** see a prefilled signup form. Create a team, switch to **Sign in**, or dismiss the form to review the draft as a guest. Choose one category for the whole group and confirm the plan with an active volunteer account. Each volunteer sees only their own log. Choose planned → travelling → arrived → admitted, or record cancellation or refusal. A refusal can start a new plan excluding that site. The team log holds up to 200 entries. The lab's shift reset preserves team journeys.
- **Volunteer profile:** select your username or open **Journeys → Volunteer profile**. Filter your journeys by their latest status. The seven-day chart counts people reported admitted by date of the update in Delhi. Visits count journeys marked arrived, admitted or turned away. Open journeys include all nonterminal entries, even when they no longer count toward incoming demand.
- **Shared demand:** signed-in teams share a planning budget. DynamoDB transactions update the private journey and `ops:incoming:v1` together. Planned, travelling and arrived entries count for two hours from their last transition. Terminal outcomes release demand. Expired entries are ignored on read and pruned on write. The shared item uses hashed identifiers and a bounded single-item design for the prototype. DUSIB figures remain unchanged. Counts cannot identify who arrived, so overlap with newer reports or unreported admissions remains possible.
- **Insights:** district totals separate count-based space, assumptions and incoming demand. Pressure uses only reported occupancy with known capacity. Open a shelter's night history for up to seven reporting dates, missing nights, peak use and counts over capacity or below half. If the snapshot predates the history feature, the dated directory supplies historical context.
- **Offline:** after a successful production visit on HTTPS or loopback, the service worker caches build assets, maps and the directory. The last public report is in local storage. A read-only journey copy lasts in the current tab's session storage and is cleared on sign-out in that tab. Close tabs on shared devices. Reconnecting refreshes data; offline edits are disabled. The language selector covers field operations; source names and the separate Simulation Lab retain their original language.
- **AWS:** the SAM template enables DynamoDB point-in-time recovery and a CloudWatch dashboard for errors, throttles, latency and database contention. Deployment can incur charges. Restore into a new table, validate data and permissions, then switch the application table configuration. Local volumes require separate backups.

### Refresh and geography

`GET /api/v1/shelters` and operations requiring current figures share `ops:dusib:v1` in DynamoDB. Visible field tabs check every minute. A conditional revision grants a 15-second refresh lease; the upstream task has an eight-second budget. Results and failure backoff last 60 seconds. During an outage the previous successful report stays available with a warning. A cold failure returns 503. The importer rejects changed row counts, malformed tables, empty periods and regressing dates. Review the 383-row guard before accepting a directory expansion. There is no scheduled DUSIB fetch. Check upstream access and redistribution terms before publication.

`ops:geography:v1` is seeded once from the sanitized directory and [area references](api/anchors.json). **172** coordinates come from DUSIB profiles, including 108 corrected coordinate pairs. **211** records have only a nearby premise or landmark; grey pins support area searches and are excluded from allocation. A changed name for a known code suppresses its old profile until review. The archived lab map remains unchanged. The source and snapshot items have no TTL.

Area references use DUSIB shelter codes and © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL, via the [BBBike New Delhi extract](https://download.bbbike.org/osm/bbbike/NewDelhi/). `data/anchors.py` lists the reviewed associations (`n` = node, `w` = way). To regenerate the seed from the matching extract, install `osmium` and run `python3 data/anchors.py /path/to/NewDelhi.osm.pbf`. Inspect changed references and version the geography key before reseeding an existing database.

Google Maps directions links work without a key. Optionally configure `GOOGLE_MAPS_API_KEY` in the server environment for Google Routes driving estimates requested by signed-in volunteers. Restrict the key, billing and quotas. For deployed environments `RoutesSecret` takes a Secrets Manager name.

For operator-run batch enrichment, install `boto3` and `requests`, set `GOOGLE_MAPS_API_KEY` in the environment and run `python3 data/geocode.py` after the first report import. The script targets `TEAM_ENDPOINT` (default `http://127.0.0.1:8124`) and groups the 211 area records into 97 address searches. It checkpoints each group, skips cached lookups, and accepts `--retry` for unresolved groups. Google geocoding requests can incur charges.

The local table holds Google coordinates separately under `ops:google:coordinates:v1` with a 27-day expiry. The local server checks for expiry at startup and hourly. Keep it running for expiry or delete this temporary item before taking the server offline for extended periods. Google place IDs persist in `ops:geography:v1` as `areaPlace` for Google Maps search links only. Results must be in Delhi within 1.5 km of the reference point. A partial address, hospital, building or neighbourhood can help identify the area but does not verify an entrance. Google results never replace the Leaflet coordinates or establish eligibility for automatic routing.

To review specific destinations separately, run the local operator command with a Geocoding API key in its environment:

```sh
cd api
TEAM_ENDPOINT=http://127.0.0.1:8124 go run . geocode 813 814
```

Use only for reviewed destinations. It skips reported points and previously approved IDs, rejects ambiguous, partial, out-of-bounds, distant and non-rooftop results, and asks for confirmation before saving each Google place ID. Google coordinates are not copied to Leaflet. A place ID enables a Google directions link after the next successful refresh. Ordinary requests never run the geocoder.

### Troubleshooting

- **Port already allocated:** check `docker compose ps` and `ss -ltn` on Linux. Use one checkout for `make start`. To reuse both databases from another checkout, stop the first Go process, run `make build` in the other checkout and run `TEAM_ENDPOINT=http://127.0.0.1:8124 PANAAH_ADVICE=send go run .` from its `api` directory.
- **The tabs show different shifts:** use the same browser profile for the [anonymous handoff](#try-a-handoff). To share a shift across profiles, sign in to separate accounts on the same team.
- **The example proposes fewer than 20 places:** existing requests or stale counts can change the result. Use a fresh browser profile, or choose **Demo mode → Reset demo shift** if you can discard the current simulation.

## Coordinate a shared shift

Open **Simulation Lab** for this and the following fictional workflows. Select the Lab logo to return to field operations.

![Simulation Lab volunteer searching for three places with step-free access near JLN Stadium](docs/desktop.webp)

[Timed walkthrough](docs/submission.md) · [Mobile layout](docs/mobile.webp) · [Planner on mobile](docs/planner-mobile.webp) · [Directory on mobile](docs/directory-mobile.webp) · [Replay on mobile](docs/replay-mobile.webp)

Use two browser profiles on the same machine, for example a normal window and a private window. The local server listens only on loopback. Each profile shares one account session across its tabs.

1. **Volunteer:** choose **Team → Create team**. Pick a team name, a fictional username and a unique password of at least 12 characters. The first volunteer owns the team. Share the team name only.
2. **Caretaker:** in the second profile choose **Team → Join team**. Enter the team name, choose your own credentials and select **Caretaker · Garden Hall → Request access**.
3. **Volunteer:** open your team, verify the username and shelter, then choose **Approve**. The caretaker can now sign in. The finder, map recommendations and planner require an approved caretaker at the destination. Approval does not establish who is currently online.
4. Request three places at Garden Hall. The caretaker opens the request on **Shelter desk**, confirms within 90 seconds and checks the volunteer’s six-digit code on simulated arrival. Visible tabs refresh every two seconds. If the count is stale, use **Update availability** on the desk.

Other volunteers can join the same way. Each sees their own cases and codes. Caretakers see only their assigned shelter, its requests and the requesting volunteers’ usernames. The owner can decline pending accounts, suspend members or restore access. **Start another shift** requires every case to be received or cancelled; it clears the completed cases, resets inventory and signs everyone out while preserving accounts and roles.

[Team sign-up on mobile](docs/team.webp) · [Account implementation](api/accounts.go)

**Limits:** 32 accounts per team including pending and suspended accounts. Team and user names are case-insensitive, 3–24 ASCII letters, digits, underscores or hyphens, starting with a letter or digit. Passwords have a 72-byte maximum. There is no password recovery, identity verification or shelter affiliation check. Use fictional data. Anonymous role switching and resets remain separate from team shifts.

## Voice assistance

Select the microphone icon, choose **English** or **हिन्दी**, then start the microphone or type a phrase:

- “Four people at AIIMS, family, wheelchair.”
- “एम्स से चार लोग, परिवार, व्हीलचेयर।”

Check the landmark, group size (1–20), family and step-free filters. **Show matches / विकल्प देखें** updates the volunteer finder. The parser recognizes the six demo landmarks, preserves unspecified finder values and flags unclear numbers or locations. Clear requirements manually if needed. Requests, approvals and arrival verification still require the usual explicit actions.

**Read aloud / सुनें** summarizes nearby matches, a selected case or the caretaker queue. Arrival codes are excluded. Panaah uses the browser’s Web Speech APIs; voice quality and language availability depend on the device. The browser may process speech online. Avoid speaking names or codes. Panaah does not upload audio or transcripts to its API. The editable text and on-screen summary work without speech support.

[Hindi voice panel on mobile](docs/voice-hi.webp) · [Speech handling and phrase parser](web/src/Voice.tsx)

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

`make start` and `make run` default to `PANAAH_ADVICE=send`. Use `make start PANAAH_ADVICE=preview` for comparisons only or `PANAAH_ADVICE=off` to hide the planner and Impact. The Go process without a setting and the standalone SAM template default to `off`.

## Simulate a winter night

Open [Impact](http://127.0.0.1:8080/?view=impact) as a volunteer. The default run compares nearest-first with joint planning for 600 fictional groups from 19:00 to 05:00 IST. It uses 172 DUSIB map positions, 18 fictional places per record, a 35% probability of needing step-free access and seed `42`. **All counts below are simulated proposals.** The experiment uses only IDs and geography from the directory.

| Default run | Nearest-first | Joint planning |
| --- | ---: | ---: |
| People matched out of 2,971 | 2,422 | 2,459 |
| People without a match | 549 | 512 |
| Whole groups matched | 508 | 503 |
| Share of 3,096 places used | 78.2% | 79.4% |
| Mean distance per matched person | 1.63 km | 1.60 km |

Joint planning matched 37 more people and five fewer groups. Of the 600 groups, 22 gained a match, 27 lost one and 76 had a longer trip. Select an hour and filter **Group comparison** to inspect these differences. Select a proposed destination for its straight-line trip and utilization. **Export JSON** saves the scenario, simulated locations, groups, assignments and totals.

![Default night simulation comparing the two strategies](docs/impact.webp)

[Impact on mobile](docs/impact-mobile.webp) · [Inspect a simulated trip](docs/trip-mobile.webp)

Change the group count (10–1,000), places per site (1–100), step-free probability or seed, or close one site. On mobile, choose **Edit scenario**. Keep the seed, group count and geography fixed when testing a closure. A local experiment around [NS 128](http://127.0.0.1:8080/?view=impact&shelter=NS128) shows the reverse outcome: with the 40-group defaults, nearest-first matches 160 of 214 people and joint planning matches 156.

### Simulation assumptions

- The [Go simulation](api/impact.go) distributes arrivals across ten hourly windows. Each batch of up to ten groups starts around a random pin. Group origins vary by roughly ±2 km on each axis. Every group has 1–9 people and a 65% chance of requiring family space. Sites have independently generated family and step-free capabilities (75% and 60% probability). These assumptions have no field calibration.
- Both strategies consider the same ten sites closest to the batch pin, including any closed site in that set. A local study uses one fixed set of ten. Each strategy spends its own stock through morning, without departures, retries or new capacity. The solver optimizes each batch; it cannot anticipate later arrivals. Distances use the haversine formula. Unmatched groups are excluded from trip averages.
- `POST /api/v1/impact` checks the volunteer's session and Cedar `advise` permission. It loads geography from the bundled directory or demo map. It never writes to DynamoDB, produces actionable suggestions or changes the volunteer's shift. A six-second computation deadline fails the run without returning partial results.

## Run Midnight Replay

Open [Midnight Replay](http://127.0.0.1:8080/?view=replay) in the volunteer workspace. Choose **Start replay**, then **Next event** to advance a fictional shift from 23:58 to 00:06 IST. The clock pauses between steps.

![A second family needs a backup after Garden Hall holds its last three places](docs/replay.webp)

1. Two families each request Garden Hall's last three places. A volunteer tries to approve a request. Cedar denies the action (403).
2. The caretaker approves the first request. A second approval finds no free places (409). The first hold remains intact.
3. The volunteer sends the second request to River House under the same case ID. Both caretakers verify arrival codes. Six simulated arrivals leave zero outstanding holds.

The event log shows each command's outcome. The two approvals run in sequence; `make race` tests simultaneous approvals separately. The DUSIB comparison is historical context only.

`POST /api/v1/replay` accepts a run UUID and step number. Step zero creates or resumes the run. The server chooses the command, actor and simulated time, then runs the same Cedar checks, inventory changes, deadlines and code verification as a manual handoff. Each replay has its own DynamoDB item scoped to the volunteer's shift. Retrying a step returns the latest committed state. Reloading in the same tab resumes it; **Restart** creates a new run. The manual shift keeps its own real-time deadlines.

## Explore all shelters

Choose [Shelter map → All](http://127.0.0.1:8080/?view=all) to search 383 historical records and ten fictional sites together. Green pins show historical locations, orange pins show demo sites and orange rings mark mixed clusters. The list includes the 211 records without usable coordinates. Landmark sorting spans both datasets; district filters cover historical records only.

Choose a mapped record such as [NS 128](http://127.0.0.1:8080/?view=all&shelter=NS128). Inspect its history, select **Simulate a night here**, or see nearby demo sites compatible with your finder group. A demo detail shows the current simulated count, eligibility and distance from the group’s starting landmark. **Request space** follows the usual caretaker workflow exclusively at fictional sites. Reloading the page restores the selected record.

![Shared map with historical, demo and mixed clusters](docs/unified.webp)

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
  API -->|On cache miss| F[Python Occupancy Lambda]
  F --> U[DUSIB public report]
  S[EventBridge Scheduler] --> W[Expiry Lambda]
  W -->|Query ByDeadline, recheck and conditionally write| D
```

- **React, TypeScript, Tailwind and Leaflet:** the volunteer can filter by group size, family suitability, step-free access and landmark. The ranked list works if the map image fails. Distances and the dotted line are straight-line estimates. No road routing or GPS tracking is used.
- **Go + Chi:** `POST /api/v1/demo` issues a signed role token for the tab. An HTTP-only cookie connects tabs to one shift. `GET /api/v1/shift` returns a role-specific snapshot. Active tabs refresh every two seconds. `POST /api/v1/commands` takes an `Idempotency-Key`. An identical retry of a committed command returns its outcome with current state.
- **Accounts:** `POST /api/v1/account` manages team membership and sign-in. Passwords use bcrypt. Five failed password attempts trigger a one-minute cooldown. Each account has one 12-hour session; sign-in rotates the secret. The server verifies an HTTP-only, SameSite Strict cookie and a matching tab token. It checks membership, case ownership and shelter assignment again on write retries. Planner signatures, replay keys and retry receipts include the account identity.
- **Cedar:** [handoff.cedar](api/handoff.cedar) limits caretaker commands to the assigned shelter. Acceptance also requires current, suitable inventory. Go checks the actual number free, request version and allowed state transition. Only anonymous shifts allow choosing a role from a URL.
- **DynamoDB:** each shift fits in one versioned item. A conditional `PutItem` commits inventory, cases, event history and retry receipts together. On contention the API rereads consistently and checks the command again. Each shift allows up to 60 cases and 500 recorded commands. Teams reserve the final 60 commands for cancellations. Writes within a shift are serialized. A larger deployment would need a different data model.
- **Deadlines:** a local worker checks active shifts every three seconds. Shift refreshes and commands also expire overdue requests, including on first access after a server restart. Only the volunteer receives a live code. Five incorrect attempts release the hold. An admission consumes the held places; cancellation and expiry release them once.

### How the planner decides

For Simulation Lab requests the [Go solver](api/plan.go) considers only the ten fictional shelters. It keeps each group intact, enforces family and step-free requirements, and excludes checks aged 15 minutes or more. It subtracts outstanding pending demand from the free count for planning only. Free counts already exclude confirmed holds.

The solver uses subset dynamic programming, with `O(S × 3^G)` time and `O(2^G)` space for `S` shelters and `G` groups. It maximizes people, then groups, then minimizes person-metres and total check age. Ties use shelter IDs in draft order. The solver validates each result. If the 100 ms search budget runs out, the better of nearest-first and fewest-options-first appears as an approximate preview (`FEASIBLE_LIMIT`) with sending disabled.

`POST /api/v1/advice` reads one shift snapshot without writing. In `send` mode, each assigned `OPTIMAL` suggestion carries a short-lived HMAC-SHA256 signature covering the shift, volunteer role, draft ID, requirements, site, policy, revisions and review window. It expires within 30 seconds, or earlier at the next case deadline or inventory freshness boundary. For `askSuggested`, the [API](api/advice.go) checks the retry receipt first, then revalidates the suggestion on every conditional write attempt before applying the usual `ask` rules. A conflict requires another comparison and review.

## AWS deployment

[The SAM template](infra/template.yaml) packages the web app and Go API together in one Linux ARM64 Lambda, with a separate expiry Lambda. Both use `provided.al2023`. The local build uses DynamoDB Local, while the AWS stack provisions its own on-demand table.

The API alone invokes a third function, `Occupancy` (Python 3.12), on demand. That parser has no database permissions and returns sanitized report fields.

- **Public demo → PanaahApi:** `PublicDemo=true` adds a dedicated API Gateway HTTP API with a default HTTPS stage. Only the configured gateway ID can reach the anonymous demo. React, maps and data share one origin with the API. The handler uses a secure HTTP-only cookie and a scoped role token. No AWS credentials go to the browser. The stage targets 10 requests per second with a burst of 30. Throttling is best effort and does not cap costs.
- **IAM gateway → PanaahApi:** the separate `/api/v1/{proxy+}` endpoint requires `AWS_IAM`. Clients sign requests with SigV4, retain the cookie, and send the demo role token in `X-Panaah-Token`. Shifts are partitioned by IAM identity and cookie, separately from public simulations.
- **EventBridge Scheduler → PanaahExpiry:** every minute the worker queries `ByDeadline`, a sparse DynamoDB index of manual shifts with pending deadlines. It rereads each due item consistently and uses the same conditional writes as the API. Index lag or a delayed invocation cannot extend an offer because commands check deadlines too. Replay items stay out of this index.
- **Storage and permissions:** anonymous shifts and replays use a `purgeAt` TTL of 24 hours after each write. TTL deletion is asynchronous. Hosted accounts require the explicit SAM parameter `TeamAccounts=true` (default `false`). Teams have no automatic deletion. Review retention and registration controls before enabling them on a public endpoint. Both functions can read and conditionally write table items. Only the worker can query the index. The template sets seven-day log retention.

### Verify the packages locally

Install AWS SAM CLI for `make sam-build`. The [runtime smoke test](infra/smoke.py) also needs Linux, Python with `boto3` and `PyYAML`, and `qemu-aarch64` on non-ARM64 machines. The test uses the compiled binaries from the SAM build. To reproduce the CLI environment with Python 3.12, run from the repository root:

```sh
python3.12 -m venv .local/sam
source .local/sam/bin/activate
python -m pip install 'aws-sam-cli==1.175.0' boto3 PyYAML requests
make sam-build  # lint template and compile both .aws-sam/build/*/bootstrap files
make sam-smoke  # rebuild, run both binaries and remove the temporary local table
```

Override `SAM`, `PYTHON` or `QEMU` with executable paths as needed. The test provides a loopback Lambda Runtime API stub, synthetic API Gateway events, dummy credentials and DynamoDB Local. It checks the packaged browser assets, gateway isolation, the 11/20 comparison, a reviewed send and retry, a local simulation with a closure, team session recovery across Lambda processes, Cedar denial and scheduled expiry. These commands do not deploy resources.

### Publish and verify an authorized stack

Use a temporary, scoped AWS profile with permission to deploy the template and manage SAM artifacts. Check the account, credits and billing alerts first. `make deploy-public` creates or updates public, billable resources without an interactive change-set prompt. It defaults to stack `panaah-winter` in Mumbai (`ap-south-1`), profile `panaah`, and passes `PANAAH_ADVICE` as `AdviceMode` (default `send`). The template alone defaults to `PublicDemo=false` and `AdviceMode=off`.

```sh
make deploy-public
python3 infra/verify.py
```

Use `make deploy-public TEAM_ACCOUNTS=true` to enable persistent accounts and shared incoming demand for signed-in volunteers. The hosted app keeps saved reports and journeys available in read-only mode during connection loss; journey updates require the live API.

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
| Chrome / Playwright | All 29 scenarios passed, including a handoff across independent profiles, suspension, shift renewal, the shared map, simulation exports, mobile trip inspection, stale responses and case recovery. |
| Team accounts | A fresh sign-in succeeded after restarting the team database. Go integration tests covered two volunteers, two shelter desks, role and case isolation, signed suggestion ownership, logout and session expiry. |
| Voice assistance | Browser tests used simulated recognition and playback to check Hindi input, editable fields, spoken text and permission errors. Typed English worked without speech APIs. Live recognition and audible playback remain unverified. |
| Winter night simulation | In 1,000-group runs on city, local and demo geography, both strategies respected capacity, closures, family and access requirements. A repeat with the same seed and settings reproduced the same output. |
| Planner contention | Ten concurrent identical retries produced one pending case. With distinct keys, one send succeeded. An intervening manual request, inventory edit or expiry blocked the old suggestion. |
| Replay concurrency | Twelve simultaneous attempts to create the same run and twelve retries of the same approval produced one run and one three-place hold. |
| SAM CLI 1.175.0 and QEMU 10.2.1 | Template lint, both ARM64 builds and the local bootstrap smoke test passed. |
| Python directory checks | Four tests passed, covering missing values, malformed tables, coordinate checks, contact exclusion and the saved snapshot. |

### Local planner measurements

`make benchmark-plan` runs the [reproducible fixtures](api/plan_test.go). The exact solver agreed with independent exhaustive enumeration on **100** five-group, three-site cases. On 20 synthetic ten-group, ten-site cases (seeds 19–38), it proposed space for more people than nearest-first in **17**, tied in **3**, and beat fewest-options-first in **2**. The example above also reaches 20 using fewest-options-first.

There are trade-offs. Across those 200 drafts, 25 gained a match and seven lost one compared with nearest-first. Four of the seven required step-free access. Among the 143 groups matched by both, the median distance change was zero and the largest increase was 6,110 m. Distances are straight-line estimates. The planner has no travel-time limit, and these comparisons provide no evidence of actual admissions.

On Linux amd64, Intel Core i5-13500H, Go 1.27.1, `-cpu=1` (solver SHA-256 prefix `15949db34a93`), 200 warm solves had a **0.97 ms p95** with zero cutoffs. Five benchmark runs measured 0.317–0.327 ms per solve on seed 19 and 6.54–6.65 ms on a dense all-eligible fixture, each with four allocations totaling 128 KiB per solve. These timings exclude input generation, HTTP, DynamoDB and Lambda startup.

### AWS checks · 19 December 2026 IST

These checks cover the release before group planning. The current deployment is described below.

The `panaah-winter` stack reached `CREATE_COMPLETE` in Mumbai (`ap-south-1`). All 11 Playwright scenarios passed against its public HTTPS endpoint. The deployed HTML, JavaScript, CSS, map images, directory and logo matched the local release byte for byte.

The separate IAM gateway denied an unsigned launch and accepted a SigV4 request. The public API denied a volunteer's approval, awarded exactly one of two competing approvals, preserved the count on retry and accepted the simulated arrival. A separate request went unanswered. A direct DynamoDB read confirmed that the scheduled worker reopened it and cleared the deadline without a browser or API read triggering expiry. DynamoDB reported an active deadline index and enabled TTL. CloudWatch log retention is seven days.

### AWS field operations · 20 December 2026 IST

Stack `panaah-winter` in `ap-south-1` runs application revision `3007f85` with persistent accounts enabled. The hosted app matched the local build and passed the Hindi finder, offline reload and whole-group allocation checks. The occupancy Lambda retrieved 383 DUSIB records from the 19 December night report. A signed-in volunteer's test journey persisted across sign-out, was visible as shared incoming demand, and released that demand on cancellation. The stack has point-in-time recovery enabled. DUSIB refreshes on demand; the separate Simulation Lab expiry schedule runs once a minute.

Mobile checks used browser viewports. No physical phone, participating shelter or field outcome has been verified.

## Reproduce the data import

The Simulation Lab uses the included [directory snapshot](web/public/directory.json) and map images. To rebuild that historical fixture in a Python virtual environment:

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

## License

Panaah’s original source code and accompanying documentation are available under the [MIT License](LICENSE). Keep the copyright and license notice with copies or substantial portions of the software.

The MIT grant excludes the demo video, portrait and thumbnail. Third-party libraries, fonts, icons, map imagery and data retain their respective terms. Check the [sources and credits](#sources-and-credits) before reuse. Permission to redistribute the DUSIB shelter records has not been confirmed.
