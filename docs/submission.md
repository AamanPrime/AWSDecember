# Panaah · Delhi winter shelter coordination

## Short writeup

On 17 December 2026, two Nehru Place shelters listed 50 places each. One reported 67 people overnight, the other 16. Neither count answers a volunteer’s question: **Where can this family stay together tonight?**

Panaah helps a volunteer search 383 Delhi shelters in Hindi or English. The emergency view shows up to three options, labels missing counts, and offers walking or driving estimates. Volunteers can inspect night-by-night crowding, compare whole-group plans and find backups. Maps and the last report stay available when connectivity fails.

The Go API uses the AWS SDK for Go v2 to cache on-demand DUSIB reports in DynamoDB. A transaction records a signed-in volunteer’s journey and updates shared incoming demand together. The planner subtracts that demand from estimated space. A planned arrival never guarantees admission. AWS SAM packages the Go API, Python importer and simulation expiry worker for Lambda.

In the separate Simulation Lab, three fictional families need step-free access. Taking the nearest option in order finds room for 11 people. Planning together finds room for all 20, with a longer trip for the first family. When a caretaker lowers capacity, Panaah blocks the outdated suggestion and shows a new destination. The volunteer sends one request. The caretaker holds three places and verifies arrival with a six-digit code.

In the lab, Cedar enforces caretaker permissions. In ten DynamoDB Local tests, 20 simultaneous approvals competed for three fictional places. Exactly one hold succeeded each time.

**Built by:** Aaman Sheikh. **AI assistance:** OpenCode with GPT-6.3 Astra for research, planning, code, tests, documentation and demo preparation. Piper generated the narration using the LJ Speech voice.

## Reproduce the earlier Simulation Lab recording

Run `make start` from the repository root and use a fresh browser profile. Open [Simulation Lab](http://127.0.0.1:8080/?lab=1) for the recording below. See [field operations](../README.md#field-operations) for the updated main screen. Keep all tabs in that profile. The [setup guide](../README.md#start-locally) lists prerequisites. No cloud credentials are needed.

| Video | What to try |
| --- | --- |
| 0:00 | Open **Demo mode** to see the dated DUSIB comparison. In **Delhi directory**, search for `Nehru Place` and open NS 128. |
| 0:26 | Return to **Shelter map → Plan groups → Load example → Compare plans**. Compare the 11 and 20 proposed places and the first family’s extra 952 metres. |
| 1:03 | In a second tab, open the [Shanti Hall desk](http://127.0.0.1:8080/?role=J) and update free places to nine. Replan in the volunteer tab and review group 1. While that review is open, lower [Garden Hall](http://127.0.0.1:8080/?role=B) to two. |
| 1:17 | The volunteer’s send button is disabled. Select **Replan**, review River House and send one request. If the review expires, replan again. |
| 1:32 | Open the caretaker view, confirm three places within 90 seconds, then copy the code from the volunteer tab and confirm arrival. The ten-minute hold ends. |
| 1:55 | In **Replay**, start a separate fictional run. Advance through Cedar’s 403 denial, the 409 inventory conflict, the backup and both arrivals. |
| 2:23 | Compare the [conditional write](../api/store.go) with `make race`. The replay runs decisions sequentially; the test races concurrent approvals against DynamoDB Local. |

## Evidence and scope

The video shows application revision `2e9b515993a8db285237a4316f498e8966cb7118`. A clean local clone produced the same web assets. Go vet, race-enabled Go tests, four Python tests and 19 Chrome scenarios passed on that revision. [Verification details](../README.md#verification) include later tests, solver measurements and the earlier cloud checks.

Several features added after recording are available locally. [All shelters](../README.md#explore-all-shelters) combines historical and demo geography. [Impact](../README.md#simulate-a-winter-night) compares both strategies on the same fictional night. In the default 600-group simulation, joint planning matched 37 more people and five fewer groups. The result varies with the scenario.

[Team accounts](../README.md#coordinate-a-shared-shift) let volunteers and assigned caretakers coordinate from separate browser profiles. [English and Hindi voice assistance](../README.md#voice-assistance) fills editable search filters and reads simulated status without speaking arrival codes. Speech support depends on the browser and device.

The earlier recording uses the local API, Cedar and DynamoDB Local. The current app is [deployed on AWS](https://tu6p5540n7.execute-api.ap-south-1.amazonaws.com/). The planner passed local ARM64 package tests. Straight-line distances cannot establish travel times. The 20 proposals and the three verified arrivals refer to one simulation; Midnight Replay is a separate scenario. No live shelter receives a request.

## Sources and credits

- [DUSIB occupancy report](https://delhishelterboard.in/occupancy-report/), 12–18 December 2026 snapshot. [Import and location checks](../README.md#reproduce-the-data-import) preserve missing reports and exclude contact details.
- [OpenFreeMap](https://openfreemap.org/), [© OpenMapTiles](https://openmaptiles.org/) and data from [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) under ODbL. [Map source details](../README.md#sources-and-credits).
- [AWS SDK for Go v2](https://github.com/aws/aws-sdk-go-v2), [Lambda API proxy](https://github.com/awslabs/aws-lambda-go-api-proxy) and [Cedar Go](https://github.com/cedar-policy/cedar-go) (Apache-2.0); [AWS Lambda Go](https://github.com/aws/aws-lambda-go) (MIT-0); [Chi](https://github.com/go-chi/chi) (MIT); [Go bcrypt](https://pkg.go.dev/golang.org/x/crypto/bcrypt) (BSD-3-Clause). Versions: [go.mod](../api/go.mod).
- [React](https://react.dev/), [Tailwind CSS](https://tailwindcss.com/), [Vite](https://vite.dev/) and [Leaflet.markercluster](https://github.com/Leaflet/Leaflet.markercluster) (MIT); [Leaflet](https://leafletjs.com/) (BSD-2-Clause); [Lucide](https://lucide.dev/license) (ISC, Feather portions MIT); [Inter](https://rsms.me/inter/) (OFL-1.1); [TypeScript](https://www.typescriptlang.org/) and [Playwright](https://playwright.dev/) (Apache-2.0). Versions: [npm lockfile](../web/package-lock.json).
- Edited Chrome captures of Panaah with pointer overlays, English captions and excerpts of the actual test run. Narration: [Piper](https://github.com/OHF-Voice/piper1-gpl), [US English LJ Speech model](https://huggingface.co/rhasspy/piper-voices/blob/main/en/en_US/ljspeech/medium/MODEL_CARD) trained on the public-domain [LJ Speech dataset](https://keithito.com/LJ-Speech-Dataset/). Titles: [Lato](https://www.latofonts.com/) (OFL-1.1) and [DejaVu Sans Mono](https://dejavu-fonts.github.io/License.html). Assembled with Pillow and FFmpeg.
