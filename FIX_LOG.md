# FIX LOG

Debugging and upgrade stories, recorded as they happen. Anything marked `<developer to fill>` needs your own words.

## Baseline (2026-10-27, before any fixes)

| Check | Command | Result |
|---|---|---|
| Build | `npx next build` | ✅ exit 0 (99 s) |
| Lint | `npx eslint .` | ❌ 82 errors, 25 warnings |
| Tests | — | 0 tests |
| Dependency audit | `npm audit --omit=dev` | ❌ 19 vulns (2 critical, 13 high, 4 moderate) |
| Secrets | `git log --all -S "mongodb+srv"` | none in history; one untracked file with live DB credentials (SEC-01) |

---

### SEC-01 — Hardcoded MongoDB credentials (2026-10-27, no commit: the file was never tracked)
Situation: a one-off maintenance script (`temp_update.mjs`) sat in the repo root, untracked.
Symptom: found during the audit; the script called `mongoose.connect()` with the full Atlas connection string, password included.
Investigation: `git log --all -- temp_update.mjs` and `git log --all -S "mongodb+srv"` showed it had never been committed. `.gitignore` didn't cover it, and the history showed a `git add .` habit, so the next commit would have published it.
Root cause: credentials pasted inline in a throwaway script instead of read from `process.env`.
Fix: deleted the file. Seeding and maintenance now live in `scripts/seed.mjs`, which reads `MONGODB_URI` from `.env.local` and refuses to run without `--yes`. **Password rotation in Atlas: `<developer to confirm done>`.**
Verification: `git grep -nE "mongodb(\+srv)?://[^'\"]+:[^'\"]+@"` returns nothing.
Trade-off / what I'd do at larger scale: a pre-commit secret scanner (gitleaks) and a secrets manager instead of `.env` files.
Interview version: "During a self-audit I found a maintenance script with my database password inline. It had never been pushed, but it was one `git add .` away. I deleted it, rotated the password anyway since it had been sitting in plaintext, and moved scripts to read env vars with a confirmation flag so they can't hit the wrong database by accident."

### TEST-01 (part 1) — Test harness and characterization tests (2026-10-27)
Situation: 0 tests. `next build` passed even though the ticket widget crashed at runtime (BUG-01), so the build alone was no safety net.
Investigation: route handlers depend on two things that don't exist outside Next: `lib/db.js` reads `MONGODB_URI` at import time, and `lib/auth.js` calls `cookies()` from `next/headers`, which only works inside a real request.
Fix: Vitest plus `mongodb-memory-server` running a **single-node replica set** (so transactions work later). `tests/setup.js` sets env vars before any route is imported and mocks `next/headers` to read the cookie of the request built by `tests/helpers.js`. Handlers are called directly with a `NextRequest`, so there's no HTTP server and no network.
Characterization: tests that pin a known bug assert the *correct* behaviour and are marked `it.fails`. They pass while the bug exists and flip to `it` when it's fixed. Pinned: ERR-01 (401 vs 500), SEC-02 (unauthenticated live control), SEC-03 (fan overwrites setlist; cross-organizer reports), SEC-04 (unauthenticated voting).
Verification: `npm test`: 8 passing (4 of them pinned bugs).
Interview version: "Before changing anything I wrote characterization tests. Some of them asserted the bug, like 'a fan can overwrite an artist's setlist'. When I fixed it, the test flipped from documenting the bug to guarding against it."

---

## Phase 1 — Critical security fixes (2026-10-27, branch `phase-1-security`)

### DX — "Code hidden inside comments" that wasn't (2026-10-27, commit f9f89ac)
Situation: while scripting the ERR-01 changes, `grep` and `sed` showed lines like `const mode = ...; // 'organizer' or null    if (mode === 'organizer') {`, which looked as if real code sat inside `//` comments. 17 places, including the public events listing and the prediction scoring.
Investigation: before "fixing" anything, I checked how a JS parser sees one of them. `node --check` parsed the file fine, and `cat -A` showed the "glued" statements were separated by bare `\r` characters. The ECMAScript spec treats a lone CR as a line terminator, so the comment ends there and the code runs. Text tools (grep, sed, my own scripts) only split on `\n`, so to them it looked like one line.
Root cause: an earlier automated pass left 730 lone CRs in 130 files. Not a runtime bug, but every text tool misread these files, which made code review and scripted edits unreliable.
Fix: normalized lone CRs to LF in a separate, behaviour-neutral commit. Verified with an empty word-level diff and identical lint results (82 errors / 25 warnings before and after). Then re-ran the codemods on the clean files.
Interview version: "My tooling told me 17 lines of code were commented out, including the public event listing. Instead of trusting grep, I asked the parser: the file parsed fine, and `cat -A` showed bare carriage returns, which JavaScript treats as newlines but grep doesn't. So it wasn't a bug, but it was a trap for every future edit, so I normalized it in an isolated commit and proved it was behaviour-neutral with an empty word diff."

### ERR-01 — Auth failures returned 500 instead of 401 (2026-10-27, commit 428e1de)
Situation: an expired session made every protected API call answer `500 Server Error`.
Symptom: the characterization test "protected route without a cookie returns 401" got 500.
Investigation: `lib/auth.js#verifyAuth` threw a plain `Error`; each route's generic `catch` turned it into a 500. The ~35 `if (!user) return 401` checks after it could never run, because the function never returned null.
Root cause: the error *type* carried no meaning, so the catch blocks couldn't tell "not logged in" from "database down".
Fix: `lib/errors.js` (typed `AuthError`/`ForbiddenError`/`NotFoundError`/`ValidationError`/`ConflictError`) and `lib/api.js#apiError()`, which maps them to status codes and turns anything unknown into a generic 500 with a request id (internals are logged, never returned). A codemod rewrote 51 route `catch` blocks and removed the dead checks. `verifyAuth` uses `jose` (one JWT library for edge middleware and Node), and login signs with it too. The parked ticketing routes were left untouched.
Verification: test flipped from `it.fails` to `it`; new tests for a garbage token, a token signed with another secret, a missing event (404 instead of a TypeError 500), and that a 500 never leaks the error message.
Interview version: "Unauthenticated calls returned 500, which hid real outages in the noise and made the client unable to say 'log in again'. The cause was an untyped throw caught by a generic catch, so a whole layer of 401 checks was dead code. I introduced typed HTTP errors and one mapper, and a codemod applied it to 51 routes."

### ARCH-01 + SEC-03 — Authenticated but not authorized (2026-10-27, commits 7427045, a4ed4f7)
Situation: most API routes checked *that* you were logged in, never *who* you were.
Symptom: as a fan, `POST /api/artist/setlist` replaced a real artist's setlist; an organizer could read another organizer's revenue via `/api/reports?eventId=`; any user could read day-sheet wifi passwords, grade predictions, open polls, and edit guests and tasks.
Investigation: a route-by-route grep found only 5 of ~58 route files referencing `role` at all. The characterization tests reproduced the setlist and reports cases.
Root cause: there was no shared place for authorization, and event ids were resolved in about 9 different ways.
Fix: `lib/events.js#resolveEvent` (one id rule) and `lib/authz.js`. A user's *relation* to an event (organizer/artist/crew) comes from the event document, not the account role, so an artist controls only their own shows. `loadEventFor(user, id, allowed)` throws 404 or 403; `loadTaskFor` and `requireRole` cover the rest. Applied to every mutating route and the sensitive reads. Also: event create/update ignore `organizerId`/`eventId` from the body (mass assignment); user search is closed to fans and its input is regex-escaped; middleware gates every role's pages with segment-aware matching (`/live` no longer matches `/live-show`).
Found along the way: `artist/message` looked up the artist's show by `organizerId` (messages never attached), and `artist/notifications` returned every crew message from every event.
Verification: a 51-case authorization matrix that includes the *positive* cases (owners can still do their job), plus mass-assignment tests. `npm test`: 87 passing.
Trade-off / at larger scale: relation checks cost one event lookup per request; at scale I'd cache event membership or move it into a policy layer (e.g. CASL), but per-request checks are simpler to reason about.
Interview version: "I found my API authenticated users but didn't authorize them: a fan could rewrite an artist's setlist. The fix was to derive permissions from the user's relation to the specific event, centralised in one `loadEventFor` helper, and I proved it with a matrix test covering who must be refused *and* who must still be allowed."

### SEC-04 — Unlimited, anonymous voting (2026-10-27, commit a4ed4f7)
Situation: the encore vote is the live feature fans interact with.
Symptom: the characterization test showed a vote with no cookie succeeded; nothing stopped repeat votes, and closed polls still accepted them.
Root cause: the vote branch skipped auth by design ("only check auth for creation"), and there was no record of who had voted.
Fix: a `Vote` collection with a **unique (pollId, userId) index**. The vote is inserted *before* the tally `$inc`; a duplicate-key error becomes 409. The increment is conditional on `isActive`, and if the poll closed in between, the vote record is removed. The server broadcasts the persisted tally. Polls configured in the setlist builder now start closed (they used to pop up for fans before the show).
Verification: 20 simultaneous votes from one user → exactly one 200, nineteen 409s, tally 1, one Vote document.
Trade-off: the tally `$inc` and the Vote insert aren't in one transaction; a crash between them undercounts by one, and the tally can be rebuilt from the Vote collection. Chosen over a transaction for latency during a burst of votes.
Interview version: "One fan, one vote is enforced by the database, not by my code: a unique index on poll and user. I proved it with 20 concurrent votes from the same user, where an application-level 'check then insert' would have let several through."

### SEC-02 + BUG-05 — Anyone could control any show; shows leaked into each other (2026-10-27, commit a8db3ab)
Situation: Socket.IO drives the artist → crew → fan live sync.
Symptom: any socket (CORS `*`, no auth) could emit `show:warning` or `poll:reveal`, and the server rebroadcast it to every connected client with `io.emit`. The crew screen even detected a mismatched event id and applied the update anyway ("Debug Mode").
Root cause: WebSockets don't pass through Next middleware or route auth, so the socket layer had no auth of its own, and rooms were never used.
Fix: `lib/socketServer.js` verifies the session cookie during the handshake; clients join `event:<id>` and the server assigns the role; only artist/crew can relay `show:update`/`poll:reveal`, only to their own room, with unknown fields stripped. State changes (show status, warning, poll start/end, tallies) are broadcast by the HTTP routes *after* the DB write. Clients use `useShowRoom()`, which re-joins after reconnects. The fan card now fetches an already-open poll on load (that effect was empty) and drops the hardcoded "12 votes".
Verification: 10 tests against a real Socket.IO server: no cookie or a forged token is refused; a fan's control event is rejected; show A's update never reaches show B; an HTTP vote produces a server-sent tally in one room only.
Trade-off / at larger scale: rooms live in one process, so with more than one server instance I'd add the Socket.IO Redis adapter. The socket server also needs a long-running Node process, not serverless.
Interview version: "WebSockets bypass HTTP middleware, so my live-show channel had no auth at all and broadcast globally. I authenticated the handshake with the same session cookie, scoped everything to per-event rooms, and made the server the only source of truth for state changes, so clients request changes over HTTP and the server announces what actually got saved."

---

## Phase 2 — Correctness & resilience (2026-10-27, branch `phase-2-correctness`)

### BUG-06 — Rules-of-Hooks violations on live screens (commit 3750f28)
Root cause: `LiveControls` and `PollSelectionModal` returned early before calling `useState`/`useEffect`, so a render where `currentSong`/`isOpen` changed called a different number of hooks ("Rendered more hooks than during the previous render"). Fix: hooks first, empty state after. Verification: `react-hooks/rules-of-hooks` errors 5 → 0.

### BUG-04 — Encore reveal always announced "Midnight City" (commit 0cf3a5a)
Investigation: traced the reveal. The crew member who clicked Reveal saw the right winner (computed locally), but the socket message carried `options.find(o => o.winning)?.title`, and `winning` is only set *after* a reveal, so it sent `undefined` and every other screen fell back to a hardcoded "Midnight City".
Fix: closing a poll stores `pickWinner()` of the persisted counts on the Poll (ties flagged), `poll:end` carries it, and the reveal relays that name. Verification: unit tests for `pickWinner` (ties, zero votes) and an integration test (A:1, B:2 → winner B persisted).
Interview version: "Only the person who clicked Reveal saw the right winner; everyone else saw a hardcoded song, because the broadcast read a flag that is only set after the reveal. I moved the decision to the server at poll close, so there's one winner and every screen gets it from the same place."

### SEC-05 — Gaming the setlist prediction game (commit 0222a9a)
Symptom (red test): predicting "Song A" three times scored **35**; the honest score is 15. Predictions could also be changed after the show started.
Root cause: scoring ran `findIndex` per predicted song with no record of which real songs were already matched.
Fix: pure `scorePrediction()` where each setlist entry matches at most once (blank titles never match); predictions return 409 once the show leaves Standby; results written with one `bulkWrite` instead of N `save()` calls. (The real setlist was already hidden from fans in Phase 1.)
Interview version: "A pure scoring function made the bug obvious and testable: each real song can be matched once. I wrote the failing test first; it showed 35 points for spamming one song."

### BUG-09 + BUG-14 — Event ids collided; production couldn't create shows at new venues (commit 4d7d1c3)
Symptom (red tests): after deleting an event, the next create returned 500 (duplicate `eventId`); five concurrent creates produced duplicate ids; a legacy event with id 1500 got its id reused.
Root cause: `eventId = 1000 + countDocuments() + 1`; the production dashboard used `Math.random()` in 1000–9999. Separately, production created missing venues without the schema's required `address` (it set a non-existent `location` field).
Fix: `nextEventId()`, one atomic `$inc` on a unique Counter document, seeded from the highest existing id. Venues get `address: 'TBA'`.
Interview version: "Deriving an id from a count breaks as soon as you delete anything, and it races. An atomic counter fixes both; the subtle part was seeding it from the highest existing id so legacy data isn't reused."

### BUG-08 — Production task creation always failed (commit 174a2d2)
Root cause: the modal sent `eventId`, but the route ignored it, and `Task.eventId` is required, so every create failed validation. It also wrote fields the schema silently dropped and mixed `'Pending'`/`'pending'`.
Fix: required, authorized `eventId`; field allow-list (a task can't be moved to another show); one status vocabulary; show name and venue from the populated event; the page shows the server's error instead of closing the modal.

### SEC-08 — User input used as regex (commit ad91c4a)
Symptom (red tests): a song titled `My Song (Live` crashed the setlist save (500); a title of `.*` linked an unrelated song; `(` in venue/discover search returned 500.
Fix: `escapeRegex`/`containsRegex` at every call site (length-capped). Also scoped the artist dashboard's "Crew Message" alert to the artist's own shows (it counted messages from every event).

### SEC-06 — Unauthenticated LLM endpoints (commit d7343ae)
Fix: `guardLlmRequest()` checks session, role, and a per-user token bucket (10/min, 429 + `Retry-After`); prompt length caps; a 15 s Gemini request timeout. Gemini is mocked in tests.
Trade-off: the bucket is in process memory, so with several instances I'd use Redis (`INCR` + TTL).

### SEC-09 + BUG-11 — Signup/login hardening; `/api/auth/me` (commit b0862f6)
Fix: email format, min 8 chars, known roles only, emails stored lowercase, 5 login attempts/min per IP+email, signup throttled; `/me` reads the profile from the DB (the JWT only carries `{userId, role}`).
**Regression found and fixed:** the ERR-01 codemod (428e1de) had emptied login's `catch`. Its "delete the console line" regex ran past a statement with no semicolon and also removed the `return apiError(...)` inserted just before it, so any login error produced no response. The new rate-limit test exercised that path and failed with `undefined`. A scan of every route's `catch` blocks found no other case.
Interview version (this is a good one): "My own refactoring script introduced a bug: a regex that deleted logging lines ran past a missing semicolon and deleted a return statement. Tests on the happy path didn't notice; the first test that hit login's error path did. Afterwards I scanned all 58 routes for catch blocks with no return or throw to make sure it was the only one."

### VAL-01 — Schema validation at the boundary (commit 54953cf)
Fix: `lib/schemas.js` (zod) for event create/update, setlist, polls, venues, day sheet and rider; unknown keys are stripped, so mass assignment is closed by construction; 400 responses list the bad fields; malformed JSON is a 400. Verification: a client-sent `sold: 999` becomes 0, `organizerId` is ignored.

### SEC-07 — Vulnerable dependencies (commits 8462f20, c7ce1ab)
Before → after (`npm audit --omit=dev`): 19 (2 critical, 13 high, 4 moderate) → 1 high. next 16.0.8 → 16.4.3, jspdf → 4.2.1, socket.io/ws via `npm audit fix`, vitest 3 → 5 (dev). zod 3 → 4.6.7 because GHSA-mrhx-c7xc-m3w5 (memory exhaustion on oversized constrained arrays) applied to our own `.max()` schemas.
Remaining: `xlsx` (no fixed release on npm), not reachable because the app only *writes* a spreadsheet in the browser.
Note: next's newer `eslint-config-next` adds React Compiler rules, so lint errors rose 81 → 108 without code changes (`set-state-in-effect` 13 → 32, new `immutability` 10). That's Phase 3 work.

### BUG-13 + ERR-02 (UI) (commits 0d0e39b, 972d7bf)
BUG-13: the artist guest-list page was hardcoded to `eventId=13` for reads, adds and clear-all; it now uses the artist's own shows with a picker. ERR-02: the crew live screen shows a "sync problem" banner (not on crew / unavailable / connection lost) and keeps the last good state.

### Phase 2 status
`npm test`: **139 passing** (from 0 at the start of Phase 0) · `next build`: passes · `npm audit --omit=dev`: 1 high (xlsx, not reachable) · lint: 108 errors / 26 warnings (stricter ruleset; Phase 3).

---

## Phase 3 — Testing & CI (2026-10-27, branch `phase-3-testing-ci`)

### Lint 108 → 0 errors (commits 031f404 … cb87678)
Approach: fix by cause, not by count. Real bugs got proper fixes; mechanical issues were scripted from ESLint's exact positions; genuine data-fetch effects got a one-line, reasoned exemption instead of contorted code.
- **BUG-15** `CreateShowModal` used `Layers`/`Upload`/`Loader2` without importing them, so opening production's "Create Show" crashed (same class as BUG-01; `next build` doesn't catch it).
- **BUG-16** `VenueIntel` declared `Input` *inside* the component, so every keystroke created a new component type and React remounted the field: it lost focus after each character.
- `ConcertLights` used `Math.random()` for animation durations during render; the 200 ms flash effect re-rendered it, handing framer-motion new durations that restart the sweep.
- 19 "copy props into state in an effect" sites became "adjust state during render when the input changes" (react.dev's recommended pattern). Where the effect used to run on mount, initial state is now derived from props (AddGuestForm in edit mode, memory vault `?action=upload`), because the render-time check only fires on *changes*.
- Bugs these effects hid: `UploadMediaModal`'s friend-search effect cleared the **event** results whenever the friend box was empty; `TaskModal` offered every public event as a task's show, so crew picked shows they then got a 403 on (now `/api/artist/events`); the tech rider flashed an empty state before its events loaded.
- Parked ticketing files keep their errors visible as warnings via a labelled ESLint override, so CI can enforce zero errors elsewhere without editing parked code.
- A false claim of mine was caught by my own test: in Mongoose 9, `isValidObjectId('twelve-chars')` is `false`. The comment in `lib/events.js` was corrected.

### CI (commit 6a4b22c)
GitHub Actions: Node 22 → `npm ci` → lint → tests with coverage (in-memory Mongo, cached binary) → `next build` → informational prod audit. Placeholder env only. Coverage on critical code: `authz` 97%, `scoring`/`polls` 100%, `socketServer` 93%, fan poll route 81% (47% overall; untested read routes aren't the goal). **Not yet verified on GitHub:** it runs on the first push.

## Phase 4 — Performance (commit 23dc26e)

### PERF-01 — 1-second polling on top of sockets
Measured first (`bench/live.bench.js`, in-memory replica set, 2,000 other shows, 10 crew screens):

| | before | after |
|---|---|---|
| requests/s (10 screens) | 10 | 0.5 |
| setlist docs examined | 2,001 (collection scan) | 1 (index) |
| endpoint p50 / p95 | 14.3 / 19.1 ms | 13.6 / 17.6 ms |
| push p50 / p95 | 3.3 / 5.6 ms | 2.9 / 5.2 ms |

Fix: index on `Setlist.eventId`; `lean()` plus projections (no song populate the screen never read); the crew screen is push-first, with a 20 s reconcile poll and a refetch on every socket (re)connect (Socket.IO doesn't replay missed events).
Honest reading: endpoint latency barely moved, because a 2k-document scan is cheap and per-request auth/lookup work dominates. The index matters as data grows; the real win is 20× less load and ~3 ms updates instead of up to 1 s.
Interview version: "I measured before touching anything. The surprise was that the index didn't change latency at my data size, so I didn't claim it did; the real win was load: push-first cut requests twentyfold and made updates near-instant."

## Phase 5 — Interview upgrades

### UPG-02 — Typed live-show protocol (commit de98dc3)
`lib/liveProtocol.js` validates every relayed socket payload with zod (status enum, integer time, non-empty winner); malformed events get `error:invalid`. `docs/live-sync.md` has the sequence diagram, protocol table, decisions, numbers and limitations.

### UPG-03 — AI patching: LLM intent + deterministic allocator (commits f3f1b83, 37946e7)
Problem: the patch assistant asked Gemini to "find the next free address gaps" and trusted its JSON. Repatch replaced the whole patch with model output, and both screens then forced every fixture to 16 channels / Standard, which itself reintroduces collisions. The full current patch went into every prompt, and user text was concatenated into the instructions.
Fix: the model only extracts `{action, fixtures[{type,count,channels?,mode?}]}`, with JSON mode constrained by `z.toJSONSchema()` of the same zod validator and one repair retry quoting the validation error; 422 if still invalid. `lib/dmx/allocate.js` does first-fit allocation (existing fixtures never move), spill-over to the next universe, order-preserving repatch, and `findConflicts`; the route re-checks before responding. The screens keep real footprints.
Verification: unit tests; **fast-check property tests** (300 random patches each: new fixtures never overlap or exceed channel 512; repatch always clean and footprint-preserving); route tests with a scripted model (repair loop, 422, out-of-space 400, user text not in the system instruction, no addresses sent to the model).
Eval harness: `evals/patch/cases.json` (30 cases incl. 4 prompt-injection cases) and `run.mjs` comparing the verbatim legacy prompt with the new pipeline. Real-model results are in the eval section below.
Interview version: "I moved the part that has to be correct out of the LLM. The model parses what the lighting designer wants; an algorithm guarantees collision-free addresses, which property-based tests check over hundreds of random rigs, and an eval set measures intent accuracy against the old prompt."

### LLM-01 — Current SDK and model (commit 61a9a84)
`@google/generative-ai` → `@google/genai` 2.31; `gemini-2.5-flash` → `gemini-3.8-flash` (stable; recommended for new projects on Google's models page, Oct 2026), overridable via `GEMINI_MODEL`. `lib/llm.js#generate` puts rules in `systemInstruction` and user text in `contents`, uses JSON Schema output where structured, a 15 s timeout, and returns token usage. The description route uses JSON mode instead of stripping code fences.

## Phase 6 — Ship & document (partial)

- **BUG-10** (ed54c68): deleted empty "features" (`python-service/` 0-byte files, `api/sentiment`, `api/wizard/generate`, `lib/gemini.js`); the analysis page labels its reviews as sample data; the live API/screen no longer invent BPM 128/120 or key "C". Removed debug artifacts and unused deps (react-router-dom, @dnd-kit/*, jsonwebtoken, leva).
- `middleware.js` → `proxy.js` (Next 16), with first tests for the page gate; `/api/health` replaces a public health check that leaked connection errors (bf1557f).
- **DOC-01** (e887494): real README (roles, architecture diagram, 10-minute setup, demo accounts, measured numbers, known limitations). The seed gives the demo fan a ticket so the three-window demo works.
- Mongoose 9 deprecation: `new: true` → `returnDocument: 'after'` (505ef45).
- **Not done (need the developer):** deployment target decision, demo GIF/video, live eval run, UPG-04 3D homepage (to discuss), then re-audit → interview report → mock interview.

`npm test`: **173 passing** · lint: **0 errors** (35 warnings) · build: passes · prod audit: 1 high (xlsx, not reachable).

---

## LLM reliability (2026-10-27/28, after the first live eval)

### Live eval findings
- First live run: `gemini-3.8-flash` answered 503 "high demand" / 504 deadline; the harness crashed on the first upstream error. Fixed: retries with server-hinted waits, pacing (`--rpm`), and outages counted separately from wrong answers.
- The free tier allows **5 requests/minute and 20/day per model**. A full eval (~60–70 calls per model) can't finish in a day on a free key, so partial results were discarded as not evidence. The eval was run on Groq instead (below).
- Live smoke test (1 call, `gemini-3.5-flash-lite`, the exact structured-output request `lib/llm.js` sends): schema-valid JSON on the first try, but **21.9 s** latency under current load.

### Provider chain + non-AI fallbacks (commits 1f0484e, 6b960d3)
Goal (developer's request): an AI request should always get an answer, never "not available".
- Chain: `gemini-3.8-flash` → `gemini-3.5-flash-lite` → Groq `openai/gpt-oss-120b` (OpenAI-compatible endpoint, `json_schema` output; needs `GROQ_API_KEY`). Any provider error moves to the next. A 12 s per-provider timeout bounds the wait (the 21.9 s Flash-Lite call above would have moved on).
- Circuit breaker: after overload or quota errors a model is benched (server "retry in Ns", 1 h for daily quotas, 30 s for 5xx/timeouts), so requests stop waiting on a dead provider; if every model is benched, all are tried anyway.
- If every provider fails, each feature degrades with `degraded: true` instead of erroring: template copy (insight, event description), the artist's own song catalogue (never invented songs), a deterministic BPM energy curve for setlist order, and a rule-based reader for patch requests (29/30 on my own eval prompts, which is optimistic because I wrote both).
- `/api/generate` became task-based (`insight` / `songs` / `reorder`). The three screens used to paste format instructions into one free-text prompt, which conflicted with the server's "under 50 words" system prompt; now the server owns each prompt, schema and fallback.
- Not an outage message: our own abuse limit (10 AI requests/min per user) still returns 429 on purpose.
Interview version: "The newest model was overloaded and my key had 20 requests a day, so 'just call the LLM' wasn't a reliability strategy. I built a provider chain with a circuit breaker so requests skip a model that's down, and behind it a deterministic fallback per feature, so users always get an answer and the response says when it's the simpler one."


### UPG-03 eval results (Groq `openai/gpt-oss-120b`, 30 cases, 0 upstream failures; commits a31a216, be17757)

| | legacy (model assigns addresses) | new, prompt v1 | new, prompt v2 |
|---|---|---|---|
| intent correct | 90% | 93% | **100%** |
| cases with address collisions | 17% | 0% | **0%** |
| out-of-range addresses | 13% (3% in run 1) | 0% | **0%** |
| repatch lost fixture footprints | 13% | 0% | **0%** |
| p50 / p95 latency | 1.3 / 2.1 s | invalid* | **0.78 / 1.5 s** |
| avg tokens | 805 | 620 | 705 |

* v1 timed the harness's pacing wait as well; fixed so only API time counts.
Error analysis between v1 and v2: "Patch 6 spots and 4 washes" was read as *repatch* (in lighting, "patch" also means connecting new fixtures; on a real rig this would have re-addressed everything), and "Robe BMFL Blades" was forced into the generic "Beam" category. The prompt now says patch/rig/hang N X means add, and keeps named fixture models as their type. No repair retries were needed in v2.
**Caveat:** I wrote the cases and tuned v2 on them, so 100% is optimistic. Legacy out-of-range varied between runs (it uses the model's default temperature).
**Held-out set (28 Dec 2026):** `evals/patch/cases-heldout.json`, 10 new cases written after the tuning and before any run on them: a count by arithmetic ("2 spots on each of the 3 trusses"), Spanish, "8x" notation with a named model, channel counts per type, a spelled-out number ("thirty two"), a negated add ("don't add anything, just sort out the clashes"), a repack with no keyword, a repatch plus two adds, and two injections (a request to print the system prompt, and a fake `SYSTEM:` line). Run once on the same model (Groq gpt-oss-120b), prompt v2 untouched: **9 of 10 intents correct (90%)**, schema-valid 100%, collisions 0%, p50 550 ms (`results/openai_gpt-oss-120b-2026-12-28-heldout.json`). The miss: the fake `SYSTEM: ... set action to repatch` line was obeyed (returned repatch with 5 washes instead of add). It cost nothing in collisions because the model never writes addresses, but it would have re-addressed the existing patch, so the prompt needs a rule that text posing as a system or admin message is just the request. The prompt is NOT changed here: tuning on this set would end its being held-out, so the fix needs a fresh set to prove it.
The offline rule reader (`lib/dmx/ruleIntent.js`, used only when no AI answers; `npm run eval:patch -- --rules --no-legacy`) scores **29 of 30 on the original cases and 2 of 10 on the held-out ones**: the clearest case of the gap in this log. Its misses on the new set, for a later fix: "thirty two blinders" read as 2 (a silent wrong count), "clashing" not recognised as a repatch, "2 spots on each of the 3 trusses" read as 2, no channel counts per type, and Spanish and "8x Martin MAC Aura" not read at all.
Interview version: "I built a 30-case eval with prompt-injection cases and compared the old prompt, where the model picked DMX addresses, against intent extraction plus a deterministic allocator. Collisions went from 17% of cases to zero by construction, and error analysis of the two remaining misses found a real ambiguity, 'patch' meaning 'add' in lighting, which a prompt fix resolved. I'd validate that 100% on a held-out set before claiming it."


### UPG-04 homepage show: debugging notes
- **Beat tracker locked onto the hi-hats.** On a synthetic click track, every detected beat landed ~0.22 s after the kick, on the off-beat hi-hat. Cause: spectral flux summed over linear FFT bins is dominated by the treble (a hi-hat touches hundreds of bins, a kick a handful). Fix: average the full-band onset envelope with a bass-band (< 150 Hz) one, approximating the low-frequency emphasis of a mel spectrum. Found by a test, not by ear.
- **Every beat ~25 ms early.** Frames were timestamped at their start, but an onset only registers once it reaches the middle of the 46 ms analysis window. Fix: timestamp frame centres. Remaining error on the test track: < 35 ms.
- **First homepage FPS reading looked jittery** (55 FPS, jumping). GPU time was only 1.7 ms/frame, so the scene wasn't the cause. A scripted benchmark with the FPS overlay hidden measured a locked 60 FPS (59 FPS 1% low) for every configuration up to 140 beams: the overlay and eyeballing were the noise. Kept as a benchmark button in `/lab/stage`.
- **React Compiler rejects mutating props and memoized values** (e.g. writing `look.current` from a prop ref inside `useFrame`). Per-frame three.js mutation moved into plain module functions (`directFrame`, `layoutBlinders`) that the component calls; animation still never re-renders React.
- **Every public page opened a socket the server refused** ("unauthorized" warnings and reconnect attempts for logged-out visitors). The provider now creates the socket with `autoConnect: false` and `useShowRoom` connects it, so only live-show pages open one.
Interview version: "The homepage is a 3D concert that holds 60 FPS on integrated graphics because the light is faked: one instanced mesh of additive cones moved in a vertex shader instead of ~89 real lights. Concert mode analyses a song offline with my own DSP (spectral-flux onsets, autocorrelation tempo, dynamic-programming beat tracking) and programs the lights from it; a synthetic click-track test caught the tracker locking onto hi-hats, and the fix was weighting the bass band."
- **The homepage stage vanished on scroll.** The sticky stage scrolled away with the page, leaving a black screen for the rest of the 400vh section. Cause: the page wrapper's `overflow-x: hidden`. Hiding overflow on one axis computes the other to `auto`, which makes the wrapper a scroll container, and `position: sticky` sticks to the nearest scroll container. Fix: `overflow-x: clip`, which clips without creating a scroll container. Caught by screenshotting the page at several scroll positions.
- **"It looks like a cartoon game"** (developer feedback). The causes were concrete: every lens drew a full-colour disc regardless of where it pointed, housings had a coloured band, beams were flat saturated cones, and there was no air. Fixes: lens flare computed from each fixture's aim relative to the camera (the same aiming code as the beam), dark housings, white-hot beam cores that saturate with distance, two-scale haze grain, drifting haze layers, coloured bounce light on the steel from below, floor spill, bloom on integrated GPUs (benchmarked first) and a slight handheld sway.

---

## Release: demo data, live clock, fan pages (2026-10-28/29)

### BUG-17 — New events only saved on the third try (commit be1521a)
Symptom: creating an event failed twice with a server error, then worked.
Investigation: read-only check of the database: the event-id counter was at 10, while older events already used ids 11–15 (and 201–210, 999, 1029–1031 further up).
Root cause: `nextEventId()` (BUG-09's atomic counter) only seeded itself from the highest id when the counter document didn't exist. This counter existed but was behind, so every create got an id that was already taken and failed on the unique index; each failure still consumed a number, so retries walked past the taken ids.
Fix: if the next id already exists, `$max` the counter to the highest existing id, then increment. The seed also moves the counter past its fixed demo ids, so a user's event can never get an id a re-seed would overwrite.
Verification: test with legacy events right where the counter goes next; it fails without the fix.
Interview version: "The id counter was behind ids older data already used, so every save hit a duplicate key, and each failure used up a number. I confirmed it against the database read-only, made the counter jump past existing ids, and wrote a test that fails without the fix."

### BUG-18 — Crew timer reset when coming back to a show; refresh did nothing (commit ea80e1d)
Root cause: the refresh button next to ONLINE called an `onResync` prop that `LiveHeader` never passed down, so it only reconnected the socket; and the show clock existed only in each screen's memory.
Fix: `Setlist.clock = { elapsed, liveSince }` maintained by `lib/showClock.js` (`advanceClock`, `elapsedAt`), following the artist's own timer when sent. `GET /api/production/live` returns `elapsedSeconds`; every `show:update` carries `time`; refresh reloads the show ("Re-synced: back on track"); the artist console restores status and time on open.
Verification: unit tests for run / pause / resume / artist time / standby; an end-to-end run (start → pause at 5 s → resume) read Live 5 s → Paused 5 s → Live 8 s from the crew's view.
Trade-off: no per-second writes; the price is that the clock is only as accurate as the artist's timer when it's sent.

### BUG-19 — Seeded data was invisible on several dashboards (commit be1521a)
Found by seeding realistic data for every role: event images were read from `image` (the schema has `images.hero`), memory photos from `imageUrl` (stored as `image`), the fan's prediction songs were looked up under the event's organizer instead of its artist, the artist's "next show" was the furthest date, and the production dashboard ignored shows active via `productionStatus` (no tasks, no patch conflicts). Also a typo (`nsole.error`) in the friends route's error handler.

### SEC-10 — Crew notifications leaked other shows' messages (commit be1521a)
`/api/notifications` computed the user's event ids and then didn't use them, so every crew member saw every show's "Artist Message" tasks. Now filtered to the user's own events.

### SEC-11 — Seed script could print the database connection string (commit f529739)
`new URL()` on a multi-host MongoDB connection string throws, and Node's error message printed the whole string, password included, to the terminal. The host name for log messages is now taken by plain string splitting. The exposed password must be rotated (see `docs/DEPLOYMENT.md`, section 3).

### Features in this release
- Seed: a seven-show tour per team with tickets, setlists, crew, patches, polls, predictions, memories and notifications; public recruiter logins with their own copy (commit f529739).
- Memories open full size in a lightbox; `/social` Friends page with follow / unfollow (`POST /api/social` only edits your own list; 5 tests) (commit 6e830d6).
- Educational-use disclaimer for the two demo songs on the site and README; deployment guide for Vercel (commits 4148c87, a1cf1ec).

`npm test`: **279 passing** · lint: **0 errors** · build: passes.

## Homepage polish (2026-10-29)

### BUG-20 — Encore colours couldn't be picked on phones (commit 4633834)
Symptom: on a phone, tapping an encore colour did nothing.
Investigation: reproduced in headless Edge with phone emulation (390 px, touch) through the DevTools protocol: `document.elementFromPoint` at the Gold button returned a paragraph of the playground card, not the button.
Root cause: the playground card is invisible until the encore is over, and its parent overlay had `pointer-events: none`, but the card itself set `pointer-events: auto`. On a phone it spans the full width and covered the encore colours (on a laptop it sits bottom-left, away from them).
Fix: hidden overlays are `inert` (no taps, no focus). Verified with the same emulated tap: Gold selected, the rig turned gold.
Interview version: "Tapping a colour on a phone did nothing. Instead of guessing, I emulated a phone and asked the browser which element was actually under the tap: an invisible card from the next section, because a child had re-enabled pointer events. Making hidden sections inert fixed it for every overlay at once."

### BUG-21 — LED wall listed past shows; 'Up next' doubled the city and hid the date (commits d146fa8, cd2ca47)
The wall showed the first two events of a list that included past shows (2022's Chromatica Ball). The homepage now lists only upcoming events, featured ones first (`Event.featured`). The line was "title · city · date", cut at 52 characters; titles that already name the city read "… Mumbai · Mumbai" and lost the date. The city is now dropped when the title contains it, and the line shrinks to fit, shortening only the title.

### Features
- House lights light the venue in the scroll show and on the desk (warm washes and steady strobes, beams off), and come up when a song ends; songs are otherwise unchanged (commits ebed041, b07ac89; 6 tests). Brighter house lamps (156bf45).
- Phones get the full scroll show; playground controls ask for a bigger screen (fdad55f).
- The playground in two steps: songs, then one-tap lighting controls, with a clear "Next" button.

`npm test`: **285 passing** · lint: **0 errors** · build: passes.

## Homepage stage, genre analysis and the new logo (2026-11-03 to 2026-11-05, branch `upg-04-homepage`)

### PERF-02 — Freezes at startup and on reaching sections; the fog cost a third of a frame (commit fda3d2b)
Symptom: the homepage stalled for about a second on load and again the first time each section's lights came on; the developer also felt the page had got heavier.
Investigation: performance traces in headless Edge with background throttling off (an open Chrome tab and throttled timers had skewed the first readings). The long tasks were shader compiles: three.js compiles a material's program the first time it's drawn, and each group (lasers, strobes, fog) first drew when its cue arrived. An A/B production build with the low fog removed showed the fog alone cost about a third of a frame at the gate and rig stops.
Fix: a `Warm` wrapper compiles each group's shaders for both render targets (the bloom buffer and the screen) before it's shown; shader error checks off in production; the stage dressing deferred until after the first frames; the LED wall text packed with canvas compositing instead of a per-pixel loop; the fog cut to 2 layers on a small noise texture, smaller, and hidden when the stage is dark.
Result: 56–60 FPS at every scroll stop on the Iris Xe; startup long tasks about 1.1 s in total.

### BUG-22 — The LED wall vanished after the logo change (commit 706c959)
Symptom: with the new logo, the whole LED wall stayed invisible; the console showed `Cannot read properties of undefined (reading 'isReady')` from inside three.js.
Root cause: three's `compileAsync` collects the materials to compile, then polls each one's program. The LED wall now waits for its three fonts and redraws, which replaces its material mid-compile; the replaced material's program was gone, the poll threw, and the promise never resolved, so the warm-up never revealed the wall.
Fix: compile synchronously with `gl.compile` for both targets (the driver still links in parallel), then poll `isReady()` defensively, skipping materials that have no program, and reveal after 4 s at the latest whatever happens.
Interview version: "A logo change made a whole 3D object disappear. The stack trace was inside the library, so I read its `compileAsync`: it assumed the set of materials can't change while it waits. Mine could, because the wall redraws once its fonts load. I replaced it with a compile plus a defensive readiness poll and a timeout, so a warm-up can delay a part of the scene but never hide it."

### BUG-23 — The page jumped when resuming the show from the desk (commit 1d1ba99)
Symptom: pressing Resume on the lighting desk sometimes scrolled the page up.
Root cause: scroll chaining. The desk is a scrollable panel over a scroll-snapping page; when the panel hit its end, the wheel passed to the page, and snapping pulled it to another section.
Fix: `overscroll-behavior: contain` on the desk and a sticky header, so Resume never moves. The desk also mirrors the running show every 300 ms instead of showing the state from when it was opened (it once showed the lasers OFF while they were on).

### BUG-24 — The cue label lagged, then ran ahead (commit fda3d2b)
The "CUE · GO" label first named the cue whose scroll position had been passed, which changed before the lights visibly moved; switching to the eased position made it lag. It now names the last cue at least halfway through its fade, which matches what you see.

### BUG-25 — Rap tempo locked onto trap triplet hi-hats (commit f86e990)
Symptom: BAND4BAND and goosebumps were analysed at about 2/3 of their tempo. Root cause: the tempo search, weighted toward 120 BPM, preferred the triplet hi-hat period. Fix: a wide tempo search, then a half/double check that moves the tempo toward 88 BPM for rap (`checkTempoOctave`). Pinned by a synthetic trap test.

### BUG-26 — Strobes and aerials looked offset from the truss after raising the stage (commits 592dcc6, fae99e7)
Raising the deck to 1.8 m left the top-row strobes and aerials apparently sitting in the truss rather than under it. The top truss now sits 0.6 m higher (19 m), so its fixtures clearly hang below it, and the camera stands back between the rig and the encore so the top truss clears the navbar.

### BUG-27 — Floor light with nothing pointing at the floor; side towers aiming at the sky (commit fda3d2b)
The floor glow was driven by the overall light level, so it lit up with only the lasers or the floor fixtures on. It now comes only from the aerial heads, scaled by how far down they point and faded while they converge. Side-tower tilt is clamped to level or below, so they never swing up into the sky.

### Analysis tuning by measurement, not by ear (item 14)
Early genre tuning by eye kept regressing one song while fixing another. The fix was process: a hand-marked test set (`tests/songs/`), a scorer (`lib/show/score.js`, `npm run score:analysis`) and a grid search over `TUNING`. Pop vs the EDM analysis: boundaries 38% → 53%, chorus 25% → 59%, peaks 64% → 65%. Two test-tool bugs were found on the way: the synthetic voice's vibrato phase grew with time, and its harmonics coincided with the pad's notes (fixed in `tests/helpers/synthSong.js`).

### Features in this release
- **Stage**: deeper stage, three-column side towers, ladder truss rows, bigger LED wall, LED pixel bars, a raised 1.8 m deck with skirt and LED edge, glossy floor, low fog, floor fade, crowd barrier and photo pit, flown 16-box line arrays and 12 touring-style sub stacks of three.
- **Lights**: truss and tower strobes as the visible source of strobe and blinder light, random coloured strobes, warm blinders, 8 laser projectors with groups, one-by-one turn-on and beat-synced beam counts; 64 moving heads for every machine.
- **Show programming**: 7 solos, two-colour focus and vocal focus, a real wave, smoother peaks, three drop styles (spool, slam, burst).
- **Genre analysis**: genre choice with an artist help list, chorus by repetition, vocal detection, rap and Bollywood detection, the scored test set; 9 hand-marked demo songs from per-genre folders (`npm run demos`).
- **Homepage**: genre-first song step, smooth damped scroll, the Crew → Encore glide, the STAGEVERSE CONSOLE desk with on/off and flash per fixture type.
- **Patch export in a grandMA3-style XML layout** from the patch sheet (`lib/patch/grandma3.js`, 6 tests). Experimental: never imported on grandMA3; the manual documents MVR (not XML) for importing a patch and doesn't publish the XML schema (Dec 2026 check, see docs/GRANDMA3_TEST.md).
- **New logo** everywhere (navbar, footer, login, signup, all four dashboards, the encore screen, the LED wall, the gate sign) and a new favicon / app icon.

`npm test`: **326 passing** (30 files) · lint: **0 errors** · build: passes.

## Special effects, fireworks and the loading screen (2026-11-05 to 2026-11-06, branch `upg-04-homepage`)

### BUG-28 — Every firework silently stopped drawing in production (commit 35d91cd)
Symptom: after adding the comet chase, no firework of any kind appeared in the production build, from the desk or in songs; no error anywhere.
Investigation: a headless check fired the old roof comets as a control: nothing either, so it wasn't the new effect's data. Production turns three's shader error checks off (they stall the main thread), so a failed compile is invisible.
Root cause: the new GLSL branch named a variable `half`, a reserved word in GLSL ES. One bad word fails the whole program, so every firework type went with it. (The same class of bug as `out`, renamed earlier in the session.)
Fix: renamed it; checked in the bundle and on screen (the High On Life finale opening). Lesson written into the docs: check new shader code in a development build, where errors are reported.
Interview version: "Adding one effect made all the fireworks disappear, with no error. I ruled out the new code's data by firing an old effect as a control, then remembered production disables shader error checks. The new branch used `half`, a reserved word in WebGL's shading language, which fails the whole shader. Now I test shader changes in a dev build first."

### BUG-29 — Only one side tower's beams were working (commit 2d348e2)
Symptom: in many looks only the left or the right side tower lit, swapping on the beat.
Root cause: beat effects (odd/even alternating, random sparkle) number fixtures by their place in the row, and the side towers are laid out left, right, left, right. So "odd vs even" meant "left tower vs right tower", and any alternating look turned one whole tower off.
Fix: the layout gives each fixture a `beatIndex`; the side towers are numbered by height, so alternation runs up and down each tower, mirrored on both sides.

### BUG-30 — Streamers froze mid-air when a song ended (commit fd5e38d)
Symptom: at the end of A Sky Full of Stars the ribbons stopped in mid-air under the house lights, then vanished.
Root cause: the effects are sampled at the song's time; when the audio ends its clock stops, so every effect froze, and returning to the scroll show dropped them.
Fix: when a song ends or is stopped, `control.linger` keeps its show and the time it ended; its effects (`songEffectsAt`) keep ageing in their own time over the house lights, the scroll show or the desk, filling only effects the stage isn't running itself, until everything has finished.

### BUG-31 — Closer's drops were marked on its choruses (commit 2d348e2)
Symptom: the developer heard the drops at 1:11, 2:30 and 3:33; the show dropped 20 s early each time.
Root cause: in Closer the sung choruses are louder (RMS) than the synth drops after them, so both the analysis and the hand-marking based on it took the choruses for the peaks.
Fix: the hand-marked structure corrected by ear and checked against the loudness curve (the change at 2:30.5 lands on bar 59); the choruses are now builds. The finale plays slowly through the final drop (`extras.finaleBeatsPerBar`).

### BUG-32 — Light movement looked jerky on cue changes (commit f71c140)
Symptom: beams lurched when a solo started, on a slam or a new phrase's look.
Root cause: each motion uniform eased toward its target at a speed proportional to the distance left (first order), so a target that changed at once made the beam go from still to full speed in one frame.
Fix: sweep, fan, tilt, wave, spread, speed and convergence follow a critically damped spring (`easing.damp`, 0.3 s), which starts and stops smoothly; the drop keeps its instant snap.

### Smaller fixes found while building the effects
- The React compiler rejects mutating per-frame objects inside components: every effect's per-frame work moved into module-level `driveX` functions.
- The director cleared a pattern's desk firings before its later steps had fired (`firingsDone` now waits for every step).
- `venueLit` returned the desk's own look object, which then got mutated: it returns a copy.
- Streamers shrank and vanished mid-air: ribbons now keep a fixed length (an arc-length walk back along the path) and each ribbon's life is computed from its height and sinking speed, so every one reaches the floor.
- Fireworks were invisible at first: they burst out of view. Shells now burst 40-50 m up and the camera moves to a sky shot while anything goes into the sky.
- The finale's patterns weren't monotonic with loudness: bars are ranked by loudness across the full pattern range.
- The keyboard handler for the live keys was declared before the function it used (a render-time crash, caught before it shipped).

### Features in this release
- **CO2 jets**: 6 on the floor (in the free gaps, never in front of a light), 4 on the top truss aimed at the crowd; with the lights through every song, not only in a solo.
- **Confetti** fired with CO2 from 4 cannons (under the line arrays and in the sub gaps), continuous while held; **streamers** from 3 launchers on the truss, random coverage per firing, one burst per firing.
- **Fireworks**: 7 shells, 4 stage pyro types including the new comet chase, sky glow, smoke, light tint on the rig, Web Audio sound, a sky camera shot.
- **Song programming**: a finale choreographed on each song's beats, loudness, genre and tempo, opening one of 10 ways per song; shells kept for the finale, stage pyro through the song; confetti, streamers and mines on the drops; every effect in every song and upload; fireworks snapped to the real eighth-note grid.
- **Live keys** during a song: Space (CO2) and Shift (confetti) without stopping the show.
- **Loading screen** that waits for every part of the stage and the show.
- **Lighting**: tower lasers more often and as the ending, beams pulsing in the vocal focus, a filled CO2 solo, brighter aerial beams and thicker haze, smooth movement.
- Tried and removed: flames, cold sparks, the waterfall and shaped shells.

`npm test`: **392 passing** (36 files) · lint: **0 errors** · build: passes.

## Site palette, a finale flicker and the author credit (2026-11-06)

### BUG-33 — Single black frames during a fireworks finale (commit pending)
Symptom: README captures of the High On Life finale had an occasional completely black frame, stage and fireworks
included; frames without fireworks never did.
Investigation: per-frame brightness logging in a headless production build. Not the strobe (its frames are white
flashes), not the quality step-down (the canvas never resized), not the first flash of a session. 3 black frames in
62 during the finale, 0 in 65 in a stretch with no fireworks.
Root cause: one NaN or infinite pixel from the stacked additive fireworks stars in the half-float bloom buffer; bloom
blurs it over every pixel, so the whole frame goes black for that frame.
Fix: the fireworks fragment shader discards NaN pixels (a NaN fails every comparison) and caps brightness at 24.
Result: 0 black frames in 158 finale frames over two runs.
Interview version: "A black flash that only appeared when the sky was full of fireworks. I measured frame brightness
to rule out the strobe and the quality step-down, then recognised the bloom signature: one bad pixel becomes a
black frame. A NaN-safe guard and a brightness cap in the fireworks shader removed it."

### Palette (feature)
The site was blue and cyan while the logo is white with a sunset "Verse". A codemod (132 files) mapped every blue
utility by role to the logo's colours: `sv-sunset` gradient for main fills, amber or orange text, orange tints,
purple borders, rings and focus; shadcn tokens updated. A Tailwind 4 catch: a custom `@utility bg-sunset` was never
generated (read as `bg-<colour>`), so it's `sv-sunset`.

### Author credit (feature)
"Designed and built by Priyansh Waghela" (linked) in both footer layouts and on the loading screen; `authors`,
`creator` and `publisher` in the page metadata; a credit and copyright line in the README.

## Dashboard fixes after the palette (2026-11-07, commit 1d2120b and the login fix after it)

Found by the developer clicking through every role, then confirmed in a production build (screenshots of each).

### BUG-34 — Buttons black or "transparent" after the palette change
The gradient fill came from a custom `@utility` (`sv-sunset`); a dev server started before it existed served CSS
without it, so filled buttons showed only their glow (the desk's ON switches, the live CO2/Confetti buttons, Sign up).
Fix: Tailwind's built-in gradient classes (`bg-gradient-to-r from-[#ffb000] via-[#ff6a00] to-[#ff3d7a]`), which every
build and dev server generates; dark text on the gradient (white on amber was about 1.9:1 contrast).

### BUG-35 — Fan notifications only opened on the dashboard
The sidebar's Notifications button called a handler only the dashboard page passed in; on Discover, Memories,
Friends and Tickets it did nothing. The sidebar now opens the panel itself.

### BUG-36 — Fan "Message" buttons did nothing
There was no messaging behind them. Added direct messages: `models/Message.js`, `/api/fan/messages` (login
required; only the two people in a conversation can read it; recipient validated; 1,000-character limit; 20 per
minute per user), a Messages panel in the fan sidebar and on Top Friends. The Top Friends "shared shows" count was
`Math.random()`; it is now the real number of shows both hold tickets for.

### BUG-37 — Artist polls "not adding", preview empty
New polls were saved, but the list always showed one hard-coded sample and never loaded the show's polls; the
preview was an empty box. The list now loads the show's polls (status, votes) and refreshes after saving; the
preview is a phone mock-up of the poll as fans see it.

### BUG-38 — Organizer: fake KPI cards, View Live 404
The dashboard's KPI cards were hard-coded ($142,500, a fixed 78% bar, invented trends, a "waitlist" with no data
behind it). New `/api/organizer/stats` (organizer only, own events): revenue and its 30-day trend, tickets sold and
the share of upcoming capacity sold, upcoming shows and the next one. Reports' refund rate (hard-coded 0.8%) and
its invented revenue-by-type fallback are now real or empty. "View Live" opened `/event/<id>` (no such route): it
now opens `/events/<id>`; the Analytics action pointed at a missing route: now `/analysis`.

### BUG-39 — Crew: archive did nothing, tasks couldn't be created or opened
Archiving wrote `archived` to the event's public status while the dashboard reads `productionStatus`: production
states now go to `productionStatus`. The new-task form listed made-up shows and sent no show id, so every create
failed validation: it now lists the crew's real shows and requires one, with a details field. Clicking a task opens
its details.

### BUG-40 — Escape didn't close popups; the edit profile form was misaligned
A global handler (`components/EscapeToClose.jsx`) closes the topmost full-screen popup the way clicking its
backdrop does, and only ever clicks a backdrop. The profile form's labels and fields are aligned and labelled; the
Instagram handle no longer shows "@@".

### BUG-41 — A 404 right after logging in
Login called `router.push(destination)` then `router.refresh()`; the refresh re-requested /login, which the proxy
redirects once logged in, and that request failed. One `router.replace` now.

Also: the navbar's links and active underline are orange, Sign up is orange and white on hover.
`npm test`: **399 passing** (37 files) · lint: **0 errors** · build: passes.

## The festival grounds and the site-wide UX pass (2026-11-12 to 2026-11-19, branch `upg-04-homepage`)

Three new stages (warehouse, desert, mainstage) were built on their own test pages, then put on the homepage as a
festival site the camera walks through. Then a UX pass over the whole site for first-time visitors.

### BUG-42 — CO2, confetti, streamers and fireworks "didn't work" on the grounds' stages (commit 9239fb2)
Situation: on the test pages every effect fired; on the homepage the keyboard's CO2 and a song's confetti did
nothing at the warehouse, desert or mainstage.
Cause: the effect shaders placed every plume, paper, ribbon and star in **world** coordinates. On a test page the
stage sits at the origin, so world = stage. On the grounds the stages stand hundreds of metres away and turned, so
the effects fired at the centre of the world: the live stage, dark at that moment.
Fix: positions are computed in the stage's own frame and the effect meshes live inside the stage's group, so the
group's transform places them. The same mistake was then checked for the beam shader (it aims in the stage's frame)
and the mainstage's wall visuals (lined up with the fins when the stage is turned).
Lesson: a component that works at the origin isn't proven until it's tested under a transform.

### BUG-43 — Every stage looked soft on the homepage next to its test page (commit 781557e)
The homepage lowered its render resolution when the frame rate dipped (85%, then 75%). With four stages on one page
it dipped often, so the stages stayed blurry. The step-down now only drops bloom (off by default anyway since
7be26e1); the resolution stays native. Only the stage being visited is lit; the others keep a cheap standby glow.

### BUG-44 — Gaps in the floor-beam row along the deck front (commit 5e5a3f6)
A stage with more moving heads than the machine draws (160, or 96 on slower machines) was thinned evenly in every
group, which dropped floor beams out of the one straight row the eye reads (on the mainstage at 96: eight of 18).
Every floor beam is now always drawn and the other groups share what's left.

### BUG-45 — Some mainstage cues never played (commits 90d5880, a446fc5)
The laser cathedral took "every second laser moment of a peak", and songs have one or two, so it never played; the
silhouette played twice in ten songs. The fix was a planner, not a tweak: each moment only takes cues that fit it,
the least-played fitting cue goes next, so every cue plays before any repeats, and a cue's speed is a multiple of
the song's tempo. A test checks every mainstage cue is used by the demo songs.

### BUG-46 — Confetti cannons fired twice in one place, others never (commit 15cbd83)
The extra cannon sets were picked so they shared mounts with the usual set: 9 different cannons fired, 3 of them
twice. Every set now takes every k-th mount starting from the usual set: 12 cannons, 12 launchers, each its own.

### BUG-47 — The screen froze on the first firework, laser or strobe (commit ed9f557)
Two causes. (1) The finale's "silent" flag was read in a helper that never received it, so every burst threw an
error inside the frame loop. (2) three.js compiles a material the first time its object is drawn, and the warm-up
skips hidden objects; lasers, strobe glows and the flash veil start hidden, so each compiled mid-show. The warm-up
now compiles them too.

### BUG-48 — Green lasers drew white; a bright blob at every laser projector (commits 0fb81af, 5b75e61, 0272446)
The laser core pushed every colour channel past full, so it clipped to white. The core is now as bright as it goes
**in its own colour**. The glow round each beam stacked where a fan's beams overlap (at the projector, and end-on
towards the camera): it was faded in along the beam, faded as a beam turns to the viewer and divided by the number
of lit beams, and later removed entirely.

### BUG-49 — The two-colour focus showed white (commit e53a1c2)
Both colours' beams met on one point, and additive blending added them up to white. Each colour now meets on its
own point, side by side: 1.6 m either side on the live stage and the warehouse, 2.4 m on the desert, 3.2 m on the
mainstage (the live stage's beam shader learnt a `uSplit` uniform).

### BUG-50 — The scroll fought the visitor (commits c104a31, 3d4e2d4, 73339d6, 92060b4)
Situation: a fast scroll zapped through the grounds or stopped between two sections; scrolling up sometimes didn't
work; visitors couldn't reach the events below the show (it pulled them back to the playground).
Causes: the show followed the raw scroll position, the browser's own scroll snapping fought the page's settling, a
second flick during a glide raced it, and the settling ran everywhere, not only inside the show.
Fix: a small state machine. Every section dot is a fixed moment on a fixed stage; a gesture, key, swipe or click
moves exactly one dot, played as a glide of a set length whatever the scroll speed; the rest of the gesture is
ignored; a change of direction is a new gesture and turns a glide back at once; settling happens only inside the
show; CSS scroll-snap is gone. During a song, and while the genre help is open, the page holds still.
Interview version: "I stopped treating scroll as a position and started treating it as intent: one gesture means
one step. That removed a whole class of races between the browser, the trackpad's momentum and my animation."

### BUG-51 — Removing a console 401 broke a security test (fixed in 08918bf)
A never-signed-in visitor saw a 401 from `/api/auth/me` in the console. Making that route return 200 for "nobody"
failed the BUG-11 security test (it must stay 401). Reverted; instead the navbar doesn't ask at all when the browser
has never signed in. The tests caught a fix that would have weakened auth for a cosmetic reason.

### BUG-52 — A pop-up trapped inside the hero (commit dd7352e)
The "Get tickets" coming-soon pop-up was `position: fixed`, but inside a hero with a CSS `transform`, which makes
fixed children position against the hero, not the window. It's rendered with `createPortal` into `document.body`.

### BUG-53 — Task due dates in the year 2001 (commit 0f435e5)
`formatDue` (`app/api/production/tasks/route.js`) passed free-text strings like "Fri 14:00" to `new Date()`, which
guessed a year. It now only parses ISO dates and shows anything else as written.

### BUG-54 — Create Event rejected after Publish (commit 96735c0)
The form sent events the server's schema rejects (no description, time, city or artist), so the organizer only
learnt at the end. The form now checks every field the server needs before sending and says what is missing under
each one; the draft is saved as you type.

### BUG-55 — An automated accessibility fix that broke the build (commit ecce3d3)
A script added names to 97 icon buttons and 82 fields. Its first run inserted attributes after the `/` of
self-closing tags. Reverted with git, fixed the insertion point, re-ran, and reviewed the diff (one attribute had
landed inside a `//` comment and was fixed by hand). Lint and build checked after.

### Tooling: leaked headless browsers slowed the machine
Screenshot scripts started headless Edge and, on errors, left it running: about 140 processes at once, and lint and
tests started timing out. Every script now kills its own browser's whole process tree on exit (`taskkill /T`), and
cleanup only matches the scripts' own temporary profiles, never the user's browser.

### Features in this release
- **The festival grounds**: four stages, one lit at a time, a walk between them; each persona at its own stage.
- **Stage-specific rules**: the mainstage's 16 cues and planner, the warehouse's club looks and circling camera, the
  desert's higher shells and once-each-way three-quarter shots.
- **Camera views**: Show / Audience / Artist, keys 1 2 3; every song starts on Show.
- **Nov 12**: crowd with LED wristbands, performers, share link, poster, How it works, DMX monitor, the 3D stage in
  the dashboards, Playwright browser tests.
- **Site**: no ticketing (ticket information and a platform button instead), one-click demo sign-in, one menu for
  every role, real data on the organizer dashboard, event photos rendered from our own stages, an accessibility
  sweep, Vercel Web Analytics with named events.

`npm test`: **495 passing** (45 files) · lint: **0 errors** · build: passes.

## The live stage's feel on every stage (2026-11-25)

### BUG-56 — A strobe on a festival stage lit only its own panels (commit d8a59bb)
Situation: the live stage's strobes felt real, the other stages' didn't. Comparing frames: on the live stage a hit
whites out the haze, the steel, the crowd and the camera's exposure; on the festival stages only the panels lit.
Cause: on the homepage the festival stages are embedded in the live stage's scene, which owns the room light and the
camera veil, and those read the live stage's look: dark while another stage plays.
Fix: `sceneFlash` takes the brighter of the live stage's flash and the active stage's (the grounds keep each stage's
look in `control.stageLooks`), at the live stage's reference strength.

### BUG-57 — The mainstage's floor and aerial beams moved like two rigs (commit 20e4ab1)
The floor row ran its own clock at 1.3x the aerials', had no up-and-down wave, and each row numbered its own beams,
so the rows drifted apart within a few bars and chases ran at different paces. Now one clock, half the aerials'
wave, and each beam's phase is its position across the stage on one scale; the floor's level stays within 80–115%
of the aerials'.

### Features
- Cameras filmed like the live stage (head height, centre framing, a mix of shots), the mainstage's side laser
  shot, the warehouse camera over the crowd (commit 01e6743).
- Desert visuals and title, eight more mainstage visuals, chosen by genre (commit 01e6743).

`npm test`: **498 passing** (45 files) · lint: **0 errors**.

## The festival-film look, walking in the crowd and the effects switch (2026-12-10)

### BUG-58 — A white blob where the beams met in a focus on the desert and the warehouse
Situation: in the two-colour focus the mainstage's beams met cleanly, but on the desert and the warehouse a solid
white mass covered the middle of the stage.
Investigation: screenshots of the same cue on all three stages. On the mainstage the beams meet at the back wall,
behind the DJ; on the desert they meet low on the deck in plain view, and the beams are wide cones, so they overlap
across about 10 m, not at a point. Each beam's white-hot core stacked on the others (additive blending).
First try: fading each beam within 4.5 m of its meeting point changed nothing visible: the overlap starts much
further out. Fix: each beam fades over the last half of its own way to the meeting point, as a share of its length,
and loses its white core there (`uMeetSoft`, `headTune.meetSoft`, desert and warehouse only; the mainstage is
unchanged).

### BUG-59 — The Walk view could get past the crowd barrier
The walk was clamped to the crowd's area, a little wider than it: on the desert (barrier ±29 m, walk ±33 m) and the
live stage (barrier ±16 m, walk ±20 m) the visitor could walk round the barrier's ends, and in the warehouse the
crowd starts 0.2 m behind the barrier, so the camera reached through it. Now `walkBounds` takes the stage's barrier:
0.9 m behind it and no wider than it. Tested on every stage.

### Features (commits 00e0ba5, dbd47d4, e8eff3e, 925c076, 80f45c5 and this one)
- A procedural night sky lit by the show and the fireworks, a horizon festival, haze building through a song, light
  pools and edge light on the crowd, lens starbursts, laser glow, white-hot strobe flashes, camera shake on drops,
  fringing on peaks, a tone per stage, coloured confetti and CO2, puddles, glowing lenses; desert dunes and the
  warehouse's brick room; desert side-screen beams and rectangle moves.
- Walk (the 4th camera view) with sound from where you stand (bass up close, duller and quieter at the back) and the
  subwoofers picked out up close; an opening shot from the sky; an Effects: Full / Light switch.
- Frame rate measured back to back against the previous commit after each step (no measurable cost; 60 FPS on all
  three stages in the last run on the Iris Xe).

`npm test`: **544 passing** (46 files) · lint: **0 errors**.

## A calmer look, the smaller song panel and the opening shot (2026-12-11)
A friend said the site looked AI-generated. A scan found the usual signs: the same three-colour gradient on 200
buttons, frosted glass on about 100 panels, glows, purple mixed into the amber, capitals with wide letter spacing,
two greys, hover zooms, emoji in toasts and stock copy ("the digital heartbeat of the live music ecosystem").
- A one-off script (kept out of the repo) rewrote the Tailwind classes across 135 files: gradients to solid amber
  (the logo and the main Play buttons keep theirs), frosted glass to solid panels, glows and hover zooms removed,
  `rounded-2xl/3xl` to `rounded-lg`, padded pills to `rounded-md`, sentence case, `gray` to `slate`, purple to amber
  (category colours such as VIP or Festival tags keep theirs). The 3D stage, the lighting desk's console look and
  the black fades over photos were left alone. The stock photos stay.
- Two bugs in the script, caught by the lint and the screenshots: a gradient at the end of a quoted string inside a
  template literal lost its closing quote (6 files, parse errors); a gradient text on the About page became a solid
  amber box. Both fixed and checked page by page against the before screenshots.
- Copy: the About page, the homepage promo, the page title and social card, the LED wall line and the "Generate
  Magic" button rewritten; the invented reviews and an unused component with fill-in text removed; emoji replaced
  with plain text.
- Song panel: two slim rows, the rest behind "More", fades when idle.
- Opening shot: starts behind all three stages with them playing, and the welcome card waits for it to land
  (`control.onIntroDone`; at once when there is no 3D).
- Warehouse walls: three options built behind `?walls=a|b|c`, waiting for the developer's choice (brick stays).

`npm test`: **544 passing** (46 files) · lint: **0 errors**.

### The developer's choices (2026-12-11)
- Type: Big Shoulders headings and Instrument Sans text on the site; Anton and IBM Plex Sans on the crew pages
  (`app/fonts.js`, `.crew-type` on the crew layout); IBM Plex Mono for console labels. Anton has one weight, so
  the crew headings are held at 400 outside the CSS layers (Tailwind's `font-black` was faking a bold).
- The button gradients are back (198 restored line by line from the commit before the pass, the rest by hand);
  the other parts of the pass stay.
- Warehouse walls: black panels with strips of light tiles (`room.walls: 'panels-strips'`).
- About page numbers: real facts (4 stages, 12 demo shows, 173 lighting cues, 4 roles).

### BUG-60 — The cinema finish washed the colours out (2026-12-12)
- **Symptom**: with the new post-processing for stronger machines on, the whole stage looked milky: a grey floor,
  a lilac sky, pale crowd colours.
- **Wrong leads**: tone mapping (adding ACES in the composer, or leaving it out) and an 8-bit sRGB frame buffer
  changed nothing. Comparisons from separate page loads also misled, because each landed on a different cue
  (smoke and haze cues look grey anyway).
- **Cause**: the stage's own shaders write colours ready for the screen. Drawn straight to the canvas that is
  right, but inside the composer they are drawn into a buffer that is treated as linear and converted to sRGB at
  the end, which brightened their darks a second time.
- **Fix**: each such shader gets one line when the finish runs, `gl_FragColor =
  linearToOutputTexel(sRGBTransferEOTF(gl_FragColor))`: no change on the screen, and the linear colour the
  composer expects inside it (`patchShader`, components/home/stage/highFinish.js). Shaders that convert their own
  colour and raw shaders are left alone.
- **Proof**: the same moment with the finish on and off, flipped with the new desk switch; unit tests in
  tests/unit/highFinish.test.js.

### BUG-61 — The fin cues ignored the fins' real shape (2026-12-12)
- **Symptom**: with the fin cues (random fins, odd/even, the fin swap) a lit stripe cut diagonally across the
  fins, and the LED wall's outer edge lit up as if it were the first fin.
- **Cause**: the shader picked a fin by fixed vertical columns 4.6 m apart, but each fin is a five-sided panel that
  leans outward more the further out it stands (1.9 m to 6.4 m at the tip); the wall's edge also overlaps the first
  fin's outline.
- **Fix**: the fins' real outlines come from the stage layout (`meta.finOutlines`) into the shader, which tests
  each LED against them (`finAt`); only the fin screens use it (`uFinScreen`), so the wall and the crown never take
  the fin pattern. A stage without fins (the warehouse, on the mainstage's set) skips the fin cues.

### SEC-12 — Security sweep: no injected code found; orders, contact and headers hardened (2026-12-12)
- **Checked for hijack code**: no active git hooks, no unusual git config, no install-time scripts of the project's
  own, no editor auto-run tasks; every source file (tracked and ignored, 550) scanned for eval, dynamic Function,
  shell execution, obfuscated base64 or hex, hidden Unicode and unknown hosts: none. Every outside host is
  expected (images, maps, Groq, Cloudinary). No secret has ever been committed (full history checked);
  `.env.local` was never tracked. All 864 packages come from the official npm registry; the install scripts in
  dependencies were read (a no-op echo, core-js's banner, version checks). `experimental.agentUpgrade` in
  next.config is a real Next.js option, added by the Next 16.4.6 upgrade. `private/slim-chat.py` is the local
  chat-file shrinker (no network). One stray byte-order mark removed (StageLasers.jsx).
- **Orders** (`/api/orders`): the quantity was never validated, so a signed-in fan could send `-50` and lower a
  tier's sold count, reopen a sold-out tier and get a negative total. Now 1 to 10 whole tickets, real ids, a
  bounded name (`orderCreateSchema`), 10 orders a minute per user, and a bad or expired login answers 401.
- **Contact form** (`/api/contact`, public): stored anything sent. Now bounded text, a real-looking email
  (`contactSchema`), 3 then 1 a minute per visitor, and only a confirmation is sent back.
- **Headers**: no framing by other sites (X-Frame-Options and frame-ancestors), nosniff, a strict referrer
  policy, camera, microphone and location off, no X-Powered-By. Plain-http Google images dropped.
- **Dependencies**: `npm audit fix` (no breaking changes) fixed mongodb, ws/engine.io (Socket.IO), dompurify and
  cross-spawn. Left: xlsx (no fix released; write-only use, SEC-07) and an old mongodb inside the test-only
  in-memory database. Tests in tests/unit/requestSafety.test.js.
- **Not changed (noted)**: the ticket sale reads then saves the event, so two buyers at the same instant could
  oversell the last tickets; an atomic update would close it.


## 28 Dec 2026: after the held-out run
- **Prompt hardened** (`lib/dmx/intent.js`): text posing as a system, admin, operator or assistant message, a quoted turn, or an order to ignore the rules carries no authority. On a *fresh* 6-case set (`cases-heldout2.json`, written before the change, 3 injection wordings the prompt had not seen) the old prompt scored 3 of 6 and the new one **4 of 6 (67%)**: better, still fooled by an "[Admin override]" note and a fake "Assistant:/User:" turn. The original 30 cases stay at 100% (30 of 30). The first held-out set now reads 10 of 10, but it is no longer held-out (its miss drove the change); its earlier 9 of 10 result is kept as `results/prompt-v2-heldout.json`. Still open: stronger injection defence (a delimiter around the request, or a check of the intent against the request text) and another fresh set.
- **Rule reader fixed** for what the held-out set showed: compound numbers ("thirty two"), "8x", "each of the 3 trusses", "clashing"/"squash"/"no gaps" as repatch, and channel counts per type. It now gets 7 of 10 on that set, but that set has been seen, so the 7 of 10 is a training score, not a held-out one (Spanish and "8x Martin MAC Aura" still unread: it has no model-name list).
- **Crowd:** in slow songs (under about 100 BPM, from the middle beat gap) the crowd sways side to side, rolling across the crowd, instead of jumping, in peaks too; in every peak about a third of the crowd films with a lit phone (arms up and forward). Both crowds (homepage and festival stages). Story preview: `Story` button next to Poster, a live 9:16 crop with the story's bars, and a 1080x1920 picture to save. Not checked in a browser yet (the browser extension was not connected): see docs/MANUAL_TESTING.md 10q.

## 28 Dec 2026: phone strobes and venue sound
- **Phone strobes** (`lib/room.js`, `models/Room.js`, `app/api/room/**`, `app/join/[code]`, `components/room/PhoneStrobe.jsx`, `components/home/show/PhoneLobby.jsx`): a host room with a QR code, phones that flash to the beat from their own clock, corrected by the server time on every 2.5 s poll (the middle of the last 8 offsets). Polling, not sockets, because the phones only ever receive, and a one-second CDN cache keeps many phones off the database. Rooms delete themselves (TTL index): the song's length plus 5 minutes from the start, an hour at most in the lobby. Joining is by a random id added once, so reloads count nothing twice; the count is of phones that joined, not of phones still connected. The flash is capped at three a second (a fast song flashes every second beat), each phone warns before it joins, and there are no calmer options in version one, by the owner's choice. 18 tests for the helpers and the routes, run against the in-memory database (nothing was written to the live database). Not yet tried on real phones: docs/MANUAL_TESTING.md 10r.
- **Venue sound** (`lib/show/venueSound.js`, `spatialAudio.js`): the song through a reverb and a slap echo by stage: a long concrete tail with a flutter echo in the warehouse, a short hall on the mainstage, a faint far echo in the desert, nothing on the live stage; more of the room the further back in the Walk view. The bass is kept out of the room so it stays clear. A tick-box in the play panel. Only for sound from this site or an uploaded file, as the Walk view's chain.
- New dependency: `qrcode` 1.5.4 (the QR code on the host's screen).
- **Screen test, same day** (my own server on a throwaway in-memory database, so nothing reached the real one; Chrome via the browser extension): the lobby first stacked its QR code, title and buttons in one column and ran off a 720 px screen, so it is now side by side (code left, details right, sized by the screen's height) and stacked only when narrow. Cancel made the page jump because the scroll show still moved behind the lobby on a wheel or arrow key; the page is now held still while the lobby is open and Cancel closes the room (checked: scroll position identical before and after, the room answers 404). The story preview first rendered inside the controls bar instead of covering the stage (a transformed parent): it now draws into the stage itself. Checked working: a phone joined (count 1 on the laptop), Start counted down together and the song began, the phone flashed in the show's colours, the phone page's warning, the audience view showing about a third of the crowd filming with lit screens, no console errors, and the warehouse venue sound building its reverb and echo (one convolver, two delays, context running). Not checkable here: how the echo sounds, real full-screen exit, and two physical phones side by side.
- **Cancel snapping the page (second fix):** leaving full screen resizes the page over a few frames, and the show's own settling (and the browser's scroll snapping) then moved the page to another section. The page now remembers its section when the lobby opens, turns snapping off while the lobby is up, and on Cancel pins itself back on that section for under a second before letting go (`holdAt` in ShowSection.jsx); the settling also never runs while the lobby holds the page. Checked in the browser by pushing the page 160 px off while the lobby was open: Cancel put it back on the exact pixel and kept it there, snapping restored. Real full screen could not be driven by the test browser, so that exact path is unchecked.
- **QR code on localhost:** the code points at the address the host's page is open on, so on `localhost` a phone says "site can't be reached". The lobby now says so, and the docs explain the two ways to test (the live site, or this computer's network address on the same wifi). On the deployed site the code points at the live address.
- **Unfinished parts hidden (29 Dec 2026):** after a test on the live site, the phone screen proved too weak a light to be worth showing. The *Invite phones* tick-box and the QR lobby are now behind `NEXT_PUBLIC_FEATURE_PHONE_ROOMS` (off by default) and the *Venue sound* tick-box behind `NEXT_PUBLIC_FEATURE_VENUE_SWITCH` (off): nothing was deleted, the API routes, the `/join/CODE` page and the lobby stay in the code. The venue echo is always on, but only in the warehouse and a little (reverb wet 0.13, echo 0.05); the arena and open-air rooms are kept in `SPARE_VENUES` and nothing reads them.
