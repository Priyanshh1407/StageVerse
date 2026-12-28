# Manual testing guide

A click-by-click checklist for every upgrade made during the audit (see [`FIX_LOG.md`](../FIX_LOG.md) for the story behind each one). Each check says **what to do** and **what you should see**. IDs like `SEC-03` match the audit report.

Some protections can only be checked by trying something the UI never lets you do (another user's data, voting twice). For those there's a snippet to paste into the browser's DevTools console (F12 → Console) **while on the app's page**, so it runs with that browser's login.

> Everything here is also covered by the automated suite (`npm test`, 326 tests). This guide is for seeing it work end to end in a real browser.

---

## 0. Setup (once, ~5 minutes)

```bash
npm install
cp .env.example .env.local      # fill in MONGODB_URI and JWT_SECRET; GEMINI_API_KEY and GROQ_API_KEY for AI
npm run seed -- --yes           # demo accounts plus a full demo tour: 7 shows, tickets, setlists, crew, patches
npm run dev                     # http://localhost:3000
```

The seed prints both shows' URLs. **Re-run `npm run seed -- --yes` any time to reset both shows to Standby** before repeating the live-show tests.

**Demo accounts** (password `password123`):

| Role | Email | Home page |
|---|---|---|
| Fan | `fan@stageverse.demo` | `/dashboard` |
| Artist | `artist@stageverse.demo` | `/artist-dashboard` |
| Organizer | `organizer@stageverse.demo` | `/manage/dashboard` |
| Production crew | `production@stageverse.demo` | `/prod-dashboard` |

**Shows:** "StageVerse Demo Night" (short id **9001**) and "StageVerse Demo Night 2" (short id **9002**), same artist and crew.

**You need separate logins at once.** Each browser profile or incognito window keeps its own cookie. A simple layout: normal Chrome window = artist, Chrome incognito = crew, a second browser (Edge/Firefox) = fan.

---

## 1. Login, signup and sessions

| # | Check | Steps | Expected |
|---|---|---|---|
| 1.1 | Short password rejected (SEC-09) | `/signup`, password `short` | "Password must be at least 8 characters" |
| 1.2 | Bad email rejected (SEC-09) | `/signup`, email `not-an-email` | "Please enter a valid email address" |
| 1.3 | Emails are case-insensitive (SEC-09) | Sign up `Test@Example.com`, then try `test@example.com` | Second signup: "User already exists" |
| 1.4 | Password guessing is throttled (SEC-09) | `/login` as `fan@stageverse.demo` with a wrong password 6 times within a minute | Attempts 1–5: "Invalid credentials."; 6th: "Too many requests…". Works again after a minute |
| 1.5 | Real profile in the session (BUG-11) | Log in as the artist, open `/api/auth/me` | The artist account's real name (e.g. "Demo Artist" if the seed created it) and email (used to say "User") |
| 1.6 | Logged out = 401, not 500 (ERR-01) | In a logged-out window, open `/api/fan/notifications` | Status **401** with `"Unauthorized: No token provided"` |

## 2. Page access by role (proxy.js)

| # | Check | Steps | Expected |
|---|---|---|---|
| 2.1 | Anonymous users go to login | Logged out, open `/live-show` and `/tasks` | Redirected to `/login` |
| 2.2 | A role can't open another role's pages | As the fan, open `/live-show`, `/create-event`, `/prod-dashboard` | Redirected to `/dashboard` |
| 2.3 | `/live` (crew) isn't `/live-show` (artist) | As the artist, open `/live-show` → allowed; open `/live` → redirected to `/artist-dashboard` | As shown |
| 2.4 | Logged-in users skip the login page | Logged in as the organizer, open `/login` | Redirected to `/manage/dashboard` |

## 3. Nobody can act on data they don't own (SEC-03, ARCH-01)

**Log in as the fan**, open any app page, then paste each snippet into the console. Every one should print **403**.

```js
// Overwrite the artist's setlist (used to succeed)
await fetch('/api/artist/setlist', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ eventId: '9001', items: [{ title: 'Hacked' }] }) }).then(r => r.status)

// Read the real setlist to cheat at predictions (SEC-05)
await fetch('/api/artist/setlist?eventId=9001').then(r => r.status)

// Grade the prediction game
await fetch('/api/artist/declare-results', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ eventId: '9001' }) }).then(r => r.status)

// Read the day sheet (it contains the venue wifi password)
await fetch('/api/artist/day-sheet/9001').then(r => r.status)

// Change the live show's status (SEC-02)
await fetch('/api/production/live', { method: 'PUT', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ eventId: '9001', status: 'Paused' }) }).then(r => r.status)

// List every user's email
await fetch('/api/users/search?query=de').then(r => r.status)
```

**Cross-organizer revenue (IDOR).** Sign up a second organizer (e.g. `organizer2@test.dev`), log in as them, then:

```js
const { events } = await fetch('/api/events').then(r => r.json());
const demo = events.find(e => e.eventId === 9001);
await fetch(`/api/reports?eventId=${demo._id}`).then(r => r.status)   // 403 (used to return the revenue)
```

**Ownership can't be transferred.** As the demo organizer, open "StageVerse Demo Night" for editing in the organizer UI and save it. It still belongs to you. Then try to move it via the API (expected `200`, but `organizerId` unchanged):

```js
const { events } = await fetch('/api/events?mode=organizer').then(r => r.json()).then(j => ({ events: j.data }));
const ev = events.find(e => e.eventId === 9001);
await fetch(`/api/events/${ev._id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ title: ev.title, organizerId: '507f1f77bcf86cd799439011' }) }).then(r => r.json()).then(j => j.data.organizerId)
// -> still your own id
```

## 4. Live show: sync, isolation and voting

Open three windows:
- **Artist:** `/live-show` → "StageVerse Demo Night"
- **Crew:** `/live` → "StageVerse Demo Night" (use a desktop-width window; the crew screen is desktop-only)
- **Fan:** `/dashboard`

Optional fourth window, crew on the **other** show: `/live` → "StageVerse Demo Night 2".

| # | Check | Steps | Expected |
|---|---|---|---|
| 4.1 | Instant sync (PERF-01) | Artist: **Start Show** | Crew screen switches to Live within about a second; first song highlighted |
| 4.2 | Shows don't leak into each other (BUG-05) | Watch the Demo Night 2 crew tab during 4.1 | Nothing changes there |
| 4.3 | Pause / resume | Artist: emergency pause, then resume | Crew status follows; timer re-syncs |
| 4.4 | Last-song alert | Artist: last-song warning → confirm | Crew gets the full-screen red alert; it clears after ~30 s |
| 4.5 | Poll goes out from the server (SEC-04) | Artist: **Trigger Encore Poll** → "Create New Poll (Template)" → activate | Fan sees the poll pop up; crew sees the question with 0 votes |
| 4.6 | Real tallies, no fake "12 votes" | Fan: vote | Crew's tally goes to 1 (it used to show 12 for every option) |
| 4.7 | One fan, one vote | Fan: try voting again; or in the fan console run the snippet below | UI won't allow it; the snippet's second call prints **409** |
| 4.8 | Late joiners see the open poll | While the poll is open, reload the fan window | Poll card comes back (used to be lost) |
| 4.9 | Server decides the winner (BUG-04) | Wait for the poll to close (60 s), then crew: **Reveal Winner** | The encore screen shows the option with the most votes (used to say "Midnight City" on other screens) |
| 4.10 | Crew sees sync problems (ERR-02) | Stop `npm run dev` while the crew screen is open | "Lost Connection" toast; amber "Sync problem" banner within ~20 s; restart the server and it recovers |
| 4.11 | Crew refresh gets back on track | Start the show, let the timer run, open another show on the crew screen, then come back | The timer shows the show's real time straight away. The refresh button next to ONLINE re-syncs it too ("Re-synced: back on track"), and the artist's screen keeps its status and time when you come back to it |

```js
// 4.7: in the FAN console while a poll is open
const { poll } = await fetch('/api/fan/poll?eventId=9001').then(r => r.json());
const vote = () => fetch('/api/fan/poll', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ pollId: poll._id, optionId: poll.options[1]._id }) }).then(r => r.status);
console.log(await vote(), await vote());   // 409 409 if you already voted in the UI, else 200 409
```

## 5. Setlist prediction game (SEC-05)

Run `npm run seed -- --yes` first so the show is on Standby.

| # | Check | Steps | Expected |
|---|---|---|---|
| 5.1 | Repeating a song doesn't multiply points | Fan console: first snippet below. Then artist: `/setlist-builder` → **Declare Results**. Then fan console: second snippet | Score **15** (used to be 35) |
| 5.2 | Predictions lock when the show starts | Artist: Start Show on Demo Night. Fan: change the prediction on `/dashboard` and save | "Predictions are closed: the show has started" |

```js
// 5.1: in the FAN console (show must be on Standby)
await fetch('/api/fan/predict', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ eventId: '9001', songs: [{ title: 'Opening Lights' }, { title: 'Opening Lights' }, { title: 'Opening Lights' }] }) }).then(r => r.status)

// 5.1, after the artist declares results: read your graded prediction
await fetch('/api/fan/predict?eventId=9001').then(r => r.json()).then(j => ({ score: j.data.score, rank: j.data.rank, status: j.data.status }))
// -> { score: 15, rank: 1, status: "graded" }
```

## 6. Artist tools

| # | Check | Steps | Expected |
|---|---|---|---|
| 6.1 | Special characters in song titles (SEC-08) | `/setlist-builder` → add a song titled `My Song (Live` → **Save Setlist** | Saves (used to crash with a server error) |
| 6.2 | Guest list per show (BUG-13) | `/guest-list` | A **Show** picker with both demo shows; adding a guest adds it to the selected show (it was hardcoded to event 13) |
| 6.3 | Venue Intel typing (BUG-16) | `/day-sheet` → pick a show → Venue Intel edit (pencil) → type a long wifi name | Typing is continuous (it used to lose focus after every character) |
| 6.4 | Tech rider loading | `/tech-rider` | Loads the first show's rider without flashing an empty state |
| 6.5 | Polls start closed | `/setlist-builder` → configure an encore poll | Fans don't see it until the artist activates it on the live-show screen |

## 6b. Fan pages

| # | Check | Steps | Expected |
|---|---|---|---|
| 6b.1 | Memories enlarge | Fan: `/memory-vault` (or the dashboard's Memory Vault strip) → click a photo | It opens full size with its title, artist, venue and date; arrow keys or the side buttons step through; Esc, × or a click outside closes it |
| 6b.2 | Friends page | Fan: sidebar → **Friends** (`/social`) | Shows your friends are going to, the people you follow (shows together, their next show) and people going to your shows. Follow someone: they move to Following; unfollow them again |

## 7. Organizer and production tools

| # | Check | Steps | Expected |
|---|---|---|---|
| 7.1 | Event ids never collide (BUG-09) | Organizer: create an event, delete it, create another | No error; each new event gets a new short id |
| 7.2 | Create Show modal opens (BUG-15) | Crew: `/prod-dashboard` → create a show | Modal opens (it used to crash on missing icons) |
| 7.3 | Show at a brand-new venue (BUG-14) | In that modal, type a venue name that doesn't exist → create | Show is created (used to fail validation) |
| 7.4 | Tasks need a show and stay scoped (BUG-08) | Crew: `/tasks` → new task without picking a show → save | Error toast, modal stays open. With a show picked it saves. The show dropdown lists only your shows |
| 7.5 | No invented data (BUG-10) | Organizer: `/analysis` | Reviews are labelled "Sample Reviews (demo data)" and the copy says sentiment analysis isn't built |
| 7.6 | Search input is literal (SEC-08) | `/explore` and the create-event venue search: type `(` | No error, just no results |
| 7.7 | New events save on the first try | Organizer: `/create-event` → fill it in → publish | Saved on the first attempt (it used to fail with a duplicate id until the counter passed the ids older events already used) |
| 7.8 | grandMA3 export | Crew: a show's patch sheet → **grandMA3** | An `.xml` file downloads with a toast "Exported N fixtures for grandMA3". In the demo show with an address clash, the clashing lines are left out, the toast says how many, and the file lists them at the top. The layout is experimental and has never been imported on grandMA3: see docs/GRANDMA3_TEST.md for the test that settles it |

**Validation (VAL-01).** As the organizer, in the console:

```js
// Malformed JSON -> 400 (used to be 500)
await fetch('/api/venues', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{oops' }).then(r => r.status)

// Missing required field -> 400 with the field name
await fetch('/api/venues', { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: 'X', city: 'Y' }) }).then(r => r.json())
```

## 8. AI features: provider chain and fallbacks (LLM-01, UPG-03)

Normal operation tries **Gemini 3.8 Flash → Gemini 3.5 Flash-Lite → Groq gpt-oss-120b**, and every AI response says which one answered. Open DevTools → **Network**, click the request (`generate`, `description` or `patch`) and look at the **Response**:
- `model` / `provider` show who answered.
- `degraded: true` means no AI answered and a non-AI fallback was used.

> Free Gemini keys allow only 20 requests/day per model. If Gemini's quota is used up, responses will show Groq. That's the chain working.

| # | Feature | Steps | Expected (AI available) |
|---|---|---|---|
| 8.1 | Organizer insight | `/manage/dashboard` → AI box → generate | Short copy; response has `degraded: false` |
| 8.2 | Event description | `/create-event` → fill artist, genre, vibe → **Generate AI** | Structured draft (HEADLINE / HOOK / …) |
| 8.3 | Song suggestions | `/setlist-builder` → **Suggest Songs with AI** | Songs added to the bank |
| 8.4 | Reorder setlist | `/setlist-builder` → **Optimize Flow** → submit | Setlist reordered |
| 8.5 | DMX patch: add (UPG-03) | Crew: `/patch-studio/9001` → AI box: `add 8 beams and 4 washes` | 12 fixtures, no overlapping addresses; washes keep 14 channels (no longer forced to 16) |
| 8.6 | "Patch" means add | `Patch 6 spots` | Spots are **added**; existing fixtures don't move |
| 8.7 | Repatch | Make two fixtures overlap, then `fix collisions` | All addresses re-packed without overlaps; every fixture keeps its channel count |
| 8.8 | Abuse limit (intentional) | Click generate 11 times within a minute | 11th: "Too many requests" (protects your quota and bill) |

**Force each fallback level.** Start the server from a *new* terminal with an override. Real environment variables take priority over `.env.local`, and closing that terminal undoes it.

Git Bash (the prefix applies to that one command only):

```bash
# Level 2: primary model fails -> Flash-Lite answers (response model: gemini-3.5-flash-lite)
GEMINI_MODEL=gemini-model-that-does-not-exist npm run dev

# Level 3: both Gemini models fail -> Groq answers (response model: openai/gpt-oss-120b)
GEMINI_API_KEY=invalid npm run dev

# Level 4: every provider fails -> non-AI fallbacks (response degraded: true)
GEMINI_API_KEY=invalid GROQ_API_KEY=invalid npm run dev
```

PowerShell (in a fresh terminal; the variable lasts until you close it):

```powershell
$env:GEMINI_MODEL='gemini-model-that-does-not-exist'; npm run dev   # level 2
$env:GEMINI_API_KEY='invalid'; npm run dev                          # level 3
$env:GEMINI_API_KEY='invalid'; $env:GROQ_API_KEY='invalid'; npm run dev   # level 4
```

With **level 4** active, repeat 8.1–8.5. Each still answers, with an "AI is busy" note:

| Feature | Fallback answer |
|---|---|
| Insight / description | Template copy built from your input |
| Song suggestions | Songs from the artist's own catalogue (seeded: Opening Lights, Midnight Drive, …) |
| Reorder | Energy curve by BPM. With the seeded setlist: Opening Lights (128) → Neon Run (118) → Slow Burn (72) → Midnight Drive (96) → Encore Anthem (140): strong opener, dip in the middle, biggest track last |
| DMX patch | `add 8 beams and 4 washes` still works (rule-based reader); `make it look cool` gets a "Try something like…" hint |

## 9. Platform checks

| # | Check | Steps | Expected |
|---|---|---|---|
| 9.1 | Health endpoint | Open `/api/health` | `{"status":"ok","db":"up","latencyMs":…}`; no connection strings or error details |
| 9.2 | No tempo invented | Crew live screen on a song without a BPM | Shows "—" (used to show 128) |
| 9.3 | Lint, tests, build | `npm run lint`, `npm test`, `npm run build` | 0 lint errors (warnings only), 326 tests passing, build succeeds |
| 9.4 | Benchmark | `npm run bench`, then open `bench/results/live-run.json` | Push p50 of a few ms; setlist lookup examines 1 document |
| 9.5 | AI eval | `npm run eval:patch -- --provider groq` (~65 Groq calls, ~15 min) | A new file in `evals/patch/results/` with 0% collisions for the new pipeline |

---

## 10. Homepage show (UPG-04)

Use the production build (`npm run build && npm start`); dev mode is much slower for 3D. Keep the laptop plugged in.

| # | Check | Steps | Expected |
|---|---|---|---|
| 10.1 | First paint | Open `/` | The headline appears immediately as HTML; the 3D stage fades in behind it a moment later |
| 10.2 | Scroll runs the show | Scroll slowly through the section (the stage stays pinned to the screen the whole way) | Warm house lights → house lights down → cue 1 stage washes → cue 2 side towers → cue 3 aerial beams and floor (each with a "CUE · GO" label; camera moves) → one card per role (Fan, Artist, Organizer, Crew), with the rig recoloured for each → a riser (beams tighten) → the drop (strobe and blinders) → "You call the encore". Scrolling back plays it backwards |
| 10.3 | Encore colour | At the encore, click a colour | The whole rig (beams, lasers, LED screens) changes to it. Nothing is saved (local only) |
| 10.4 | Lighting desk takes over | Click **Lighting desk**, move any control | The STAGEVERSE CONSOLE says you have the lights; scrolling no longer changes them. Try the grand master and blackout, each fixture type's ON/OFF and FLASH, Position (spread, tilt), Effects (movement, wave height, haze), Colour, Lasers and Rig |
| 10.5 | Strobe and the three drops | Playback: hold **STROBE**; click each DROP (**Laser spool**, **Slam**, **Burst**) | Strobe flashes only while held (the truss strobe panels light up). Spool: dark, lasers spool up from the centre, then the rig slams in. Slam: a beat of blackout, then everything. Burst: beams pinch to one point and explode out. Each releases by itself |
| 10.6 | Resume show | Click **Resume show** | The desk lets go and the scroll show takes over again |
| 10.7 | Concert mode | Playground → **EDM** → **A Sky Full of Stars** | Music plays; the rig pulses on the beat; the camera cuts on phrases; each drop opens in one of the three styles (spool, slam, burst). The timeline shows the sections and loudness; clicking it seeks and the lights follow |
| 10.8 | Desk during a song | While the song plays, touch the desk, then Resume show | The desk takes over; Resume returns to the song's programmed show at the current time |
| 10.9 | Demo list follows the folders | Move a song out of `public/audio/<genre>/`, run `npm run demos`, reload | The song is gone from its genre's list and the tile's count drops; put it back and re-run to restore |
| 10.10 | Quality tiers | Open `/?tier=0`, `/?tier=1`, `/?tier=2` | 0: poster with the 2D lights; 1: 64 moving heads, half-resolution bloom; 2: 64 moving heads, bloom, sharper (DPR up to 1.5) |
| 10.11 | Reduce motion | DevTools → Rendering → "Emulate CSS prefers-reduced-motion: reduce", reload | The poster without animation; the text, cards and desk still work |
| 10.12 | Paused off-screen | Scroll down to the events, watch Task Manager → GPU | GPU use drops to about zero (the canvas stops rendering) |
| 10.13 | Benchmark | Open `/lab/stage` → **Run benchmark** (~40 s, tab in front), then **Copy results** | Average and 1%-low FPS per configuration (full scene at DPR 1 and at native DPR) |
| 10.14 | Song analysis | `npm run demos` | Analyses the 9 songs in `public/audio/<genre>/` with their genre settings and hand-marked extras, and rewrites `public/shows/*.show.json` and `index.json` (A Sky Full of Stars: 125.1 BPM, 14 sections, 63 cues) |
| 10.15 | Phone width | DevTools device mode, 375 px | Text fits, the desk opens as a full-width panel, no horizontal scroll |
| 10.16 | No socket on public pages | Open `/` logged out, check the console | No "Socket connection error" warnings (the socket only connects on live-show pages) |
| 10.17 | Entrance | Open `/` and scroll slowly from the top | You start outside the venue: white beams searching the sky above it, warm light from the doors; scrolling walks you through the doorway; the sky beams go out |
| 10.18 | Roles on the LED wall | Scroll through the four role sections | The LED wall shows "FOR THE FAN / ARTIST / ORGANIZER / CREW" (no pop-up); each has its own beam position and colour, glides in, holds while you're in the section, then glides to the next |
| 10.19 | Playground | Scroll to the end of the show | "Play a song", step 1 of 3: the rig keeps running a looping show by itself; four genre tiles with their demo-song counts (EDM 3, Pop 2, Rap 2, Bollywood 2), "Which genre is my song?" and "Skip to running the lights" |
| 10.20 | Your own song | In the playground, click **Light up your song** and pick an MP3/WAV/OGG | "Reading your song…", then "Finding the tempo, beats and sections…", then it plays with a programmed show and its timeline; the network tab shows no upload |
| 10.21 | Rig sizes | Lighting desk → Rig → Moving heads: 64 / 96 / 140 | The rig rebuilds with that many moving heads (64 is the default on every machine) |
| 10.22 | Full screen show | In the playground click the demo song (or Light up your song, then **Start the show**) | The browser goes full screen with no navbar; "Press Esc to exit full screen" sits in the top-right corner. Stop (or the song ending) exits full screen and brings the navbar back; Esc mid-song brings the navbar back and the music keeps playing |
| 10.23 | Yellow | In the playground click **Yellow** | Yellow flash with blinders as the band kicks in (0:13); strong yellow from 1:27; yellow strobes at 1:50, 1:52, 1:54; mostly shades of yellow until 3:15, then only yellows to the end. Uploaded songs never turn yellow |
| 10.24 | Solos and focus | Play any demo song and watch the "CUE · GO" label (or the timeline) for "Solo ·" and "Focus" cues | Each solo has one fixture type alone (side towers, aerial beams, floor, washes tilting and changing colour, floor lasers, tower lasers, random coloured strobes). Focus: beams converging on centre stage, phrases 2 and 4 in two colours; "Vocal focus" phrases pulse on the beat |
| 10.25 | Playground in three steps | Scroll to the end of the show, pick a genre | Step 1 genres; step 2 that genre's songs plus "Light up your song", ending with **Next: run the lights yourself →**; step 3 has Drop (cycles spool, slam, burst), Strobe (hold), Lasers, Blinders, House lights, Blackout and colours; **More controls** opens the desk; **Back to songs** returns. No pop-up anywhere |
| 10.26 | House lights light the venue | Step 2 → **House lights** (or the desk's House lights) | Stage washes go full warm amber, strobes glow steadily in it, beams and lasers off, nothing moves; turn them off and the rig comes back |
| 10.27 | House lights after a song | Play a demo song and jump to its last seconds on the timeline | Fade to black, then the house lights come up over ~3 s with the venue lit, then the playground returns after ~5 s |
| 10.28 | Phones | Open the homepage on a phone and scroll | The whole scroll show plays; encore colours change the lights; any playground control shows "Best enjoyed on a bigger screen" |
| 10.29 | LED wall up next | Scroll to the house-lights moment and read the LED wall | "Sunburn Festival 2026: Mumbai · <date>" and "India Sneaker Festival 2026: New Delhi · <date>": city once, date visible |
| 10.30 | Scroll stops and dots | Scroll slowly and stop between sections; then click the dots on the right edge | The page settles on the nearest of the 9 sections (the drop plays on the way, it isn't a stop) and its look holds; each transition plays out over a couple of seconds; the current section's dot is lit; clicking a dot jumps there; a quick scroll still passes straight through |
| 10.31 | Role sections and house-light washes | Stop on Fan, Artist, Organizer and Crew; then on House lights | The moving heads are a faint glow and the LED wall leads; with the house lights up the washes point straight down onto the stage |
| 10.32 | The stage | Stop on "The rig comes up" | Raised deck with a skirt and lit edge; 12 sub stacks of three (with gaps) and the crowd barrier on the ground in front; a 16-box line array outside each side tower; three-column towers; the top truss's aerials and strobes clearly hang below it, and the truss isn't cut by the navbar |
| 10.33 | Floor light follows the aerials | Desk: aerials OFF, floor and lasers ON; then aerials ON and tilt them down | With the aerials off the floor stays dark; it lights up only as the aerials point down at the audience |
| 10.34 | Strobes and blinders | Desk: FLASH the strobes, then the blinders | The truss and tower strobe panels themselves light up; blinders are a warm white, coming from the truss strobes (no separate lamps) |
| 10.35 | Lasers | Play a demo song through a build and a peak | Lasers turn on one by one; sometimes only the floor ones, sometimes only the tower ones; the beam count changes on the beat, up and down; beams never dip into the crowd |
| 10.36 | Smooth scroll | Scroll from Crew toward the encore and stop | The page glides on through the drop to the encore by itself; any wheel, touch or key stops the glide. The "CUE · GO" label changes as each cue is halfway in, never ahead of the lights |
| 10.37 | Desk mirrors the show | Let a song play, open the desk without touching it | Its ON/OFF switches match what is lit right now and keep following the show; scrolling inside the desk never scrolls the page, and Resume never jumps |
| 10.38 | Genre help | Step 1 → **Which genre is my song?** | A list of artists per genre (e.g. The Chainsmokers → EDM; Maroon 5, Shawn Mendes, Justin Bieber → Pop) |
| 10.39 | Your song with a genre | Pick **Rap** → Light up your song with a rap track | Analysed with rap settings: a sensible tempo (not 2/3 speed), hooks slam in with strobes |
| 10.40 | Frame rate | Production build on the Iris Xe laptop, plugged in; stop on each section | Smooth, about 56–60 FPS (DevTools → Rendering → Frame rendering stats); no freeze when a section's lights first come on |
| 10.41 | Logo on the stage | Stop on House lights; then scroll back to the gate | The LED wall shows the white "Stage" tag with "Verse" in a script under it, in the show's colours; the gate sign shows the logo in neon (cyan and orange) |

## 10b. Logo and icon

| # | Check | Steps | Expected |
|---|---|---|---|
| 10b.1 | Site pages | Open `/`, `/login`, `/signup`, scroll to the footer | The new logo (sprayed white "Stage" with magenta/cyan offsets, sunset script "Verse") in the navbar, on both auth cards and in the footer |
| 10b.2 | Dashboards | Log in as each role | Fan and Organizer sidebars, the Artist navbar and the Production studio navbar all show the logo; on the light theme "Stage" turns dark so it stays readable |
| 10b.3 | Encore screen | Artist → a show's encore screen | The logo with "Live OS" as the corner watermark |
| 10b.4 | Favicon | Look at the browser tab; on a phone, add to home screen | The sunset "Sv" on a dark rounded square |

---

## 10c. Special effects, fireworks, live keys and the loading screen

Use a production build (`npm run build`, then `npm start`): shader errors aren't reported there, so a
broken effect simply doesn't show.

1. Load `/`: the loading screen (logo, progress bar, what's loading) covers the page and the page can't
   scroll; it fades out onto the finished stage (neon sign lit, LED wall drawn). It must never stay longer
   than about 20 s.
2. Playground → EDM → *High On Life*. On each drop: CO2 (floor and truss), confetti, streamers, mines and the
   comet chase or roman candles. **No shell bursts before the finale.** The camera looks up for the candles,
   comets and chase, not for the mines.
3. Near the end (around 3:25): the finale opens with confetti pouring for 5-8 s, streamers and a CO2 blast,
   then two bars of stage pyro only (candles, roof comets, comet chase), then the shells, building to the
   closing volley on the last strong bar.
4. Play two other demos and compare their finale openings: they start differently.
5. During a song, hold **Space**: floor and truss CO2 fire until you let go; hold **Shift**: confetti pours. The
   song keeps playing, the lights carry on, the page doesn't scroll, and the two buttons under the player bar
   light up. Click the buttons: same result. On the scroll show the keys do nothing.
6. Let a song end with streamers in the air: they keep falling under the house lights and reach the floor.
7. *Closer*: drops at 1:11, 2:30 and 3:33; the finale runs slowly through 3:33-3:53.
8. Side towers: in a peak, both towers light (alternating looks run up and down each tower, both sides).
9. Lighting desk → EFFECTS and FIREWORKS: every button fires; FINALE plays; the colour scheme and sound toggle work.

## 10d. The festival grounds (Nov 2026)

| # | Check | Steps | Expected |
|---|---|---|---|
| 10d.1 | One step per gesture | Scroll, press the arrow/Page keys, swipe or click a dot inside the show | Exactly one section moves each time, however fast you scroll; it never stops between two sections |
| 10d.2 | Both directions | Scroll down, then up during a glide | The glide turns back at once |
| 10d.3 | The walk | Go from Crew to Organizer, Fan, Artist | The camera backs away, turns and walks to the warehouse, the desert stage and the mainstage; one stage lit at a time |
| 10d.4 | Below the show | Scroll past the playground, then back up | The page scrolls freely below; coming back up lands on the playground |
| 10d.5 | Skip to events | Press Skip to events on the loader and on any section | You land on "Coming up soon" and stay there |
| 10d.6 | Stage picker | In the playground, use the arrows, then play a song | The camera walks to each stage; the song plays on the one chosen, with its own cues and camera |
| 10d.7 | Views | During a song press 1, 2, 3 (or the switch) | Show, Audience (the whole stage from the crowd), Artist (from the booth, no performer in the way); the next song starts on Show |
| 10d.8 | Effects on every stage | During a song on each stage hold Space, then Shift | CO2 and confetti fire at that stage |
| 10d.9 | Two-colour focus | Watch a focus cue | Two colours side by side, not white |
| 10d.10 | Genre help | Open "Which genre is my song?" and scroll | Only the panel scrolls; the page holds still |
| 10d.11 | Now-playing row | During a song | Link, Poster, How it works, CO2, Confetti on one line |
| 10d.12 | Phones | DevTools device toolbar, a phone size | The scroll show plays, no section dots, the playground is one card with a link to copy |
| 10d.13 | Test pages | `/lab/desert`, `/lab/mainstage`, `/lab/warehouse` | Each stage, its songs, camera buttons, the cue tester, "Your own song" |

## 10e. The site after the UX pass (Nov 2026)

| # | Check | Steps | Expected |
|---|---|---|---|
| 10e.1 | One-click demo | `/login` → Try as Fan / Artist / Organizer / Crew | Signed in to that demo account, on its dashboard |
| 10e.2 | Return path | Signed out, open `/manage/dashboard` | Sent to `/login?next=…`; after logging in as the organizer you land on `/manage/dashboard` |
| 10e.3 | Sign-up | `/signup?role=artist`, submit empty, then a real one | Artist pre-picked; every problem shown at once; signed in straight away (creates a real account) |
| 10e.4 | No ticketing | An event page → Get tickets | Ticket information card; a "Coming soon" box; `/ticket`, `/ticketing`, `/reports` redirect |
| 10e.5 | One menu | Log in as each role | The same menu everywhere: who you are, your pages, Back to the site, Log out |
| 10e.6 | Real data | Organizer dashboard | Upcoming shows, artists booked, shows with a crew, your shows by city; no revenue or made-up charts |
| 10e.7 | Event photos | Event pages, homepage cards, Events page | Renders of our own stages, by genre, the same photo for the same event |
| 10e.8 | Create Event | Publish with fields empty; leave and come back | Every missing field marked; the draft comes back with Start over |
| 10e.9 | Readability | Any page, on a phone | No text under 12 px, big tap areas, tooltips on icon buttons |
| 10e.10 | Analytics | Deployed site → Vercel project → Analytics | Visitors and page views; events Try demo, Sign up, Play song, Light up own song, Open lighting desk, Get tickets (custom events depend on the plan; nothing is counted on localhost) |

## 10f. New fixtures, the warehouse arena and the cues (Nov 26, 2026) — still to test

Use a production build (`npm run build` then `npm start`) and the FPS button on the test pages. On each stage, play at
least one EDM, one rap and one Bollywood demo song through, and once press the stage's own cues in "Every cue in the shows".

| # | Check | Steps | Expected |
|---|---|---|---|
| 10f.1 | On their own | `/lab/<stage>` → Trial fixtures: press each fixture's button | The rig goes dark, only that fixture plays at full; Whole rig brings everything back |
| 10f.2 | Switches | Turn a fixture off on the test page, open the homepage | It stays off there too; on again, it's back |
| 10f.3 | Mainstage fin washes | `/lab/mainstage`, a groove | A soft cone up each fin, neighbouring fins in the two colours, swapping every bar |
| 10f.4 | Laser-hybrid beams | Mainstage, a peak | Five thin white rods from the crown sweeping slowly over the sky; gone outside the peaks |
| 10f.5 | Cryo cue | Any stage, a demo song and one of your own | Bursts on the last four downbeats of a build (each a little longer), a blast spreading out from the centre on the drop, a burst every 8 bars of a peak (all, left, right in turn), a short burst as each groove starts, left and right in turn in the finale then a last blast; nothing in calm parts, breakdowns, the intro or the outro |
| 10f.6 | Continuous LED lines | Every festival stage, a song | Every row of LED bars is one unbroken line; the motion changes every 8 bars and follows the cue's colours, chase and sparkle |
| 10f.7 | Mainstage odd/even | Mainstage → Mainstage · odd-even chop | Neighbouring beams always opposite; the left half the mirror image of the right, in the aerials, the floor row and the towers |
| 10f.8 | Every cue plays | Each stage → open "Every cue in the shows", press every cue | Each one looks right; no frozen frame (the automated sweep found no errors on all 172 cues) |
| 10f.9 | Warehouse room | `/lab/warehouse`, Layout view and the camera buttons | A big hall: one full-width stage, one large screen, a truss on it and one over the DJ, line arrays either side, no mirror ball, nothing floating |
| 10f.10 | Beam bars only in peaks | Warehouse, a song through | The beam bars along the stage front light only in the peaks; never in a groove, a build or on a drop outside a peak |
| 10f.11 | Nothing else with the bars | Warehouse, a peak | While the bars play, the moving-head beams (aerials, towers) are off; they come back when the peak ends |
| 10f.12 | Beam bars' look | Warehouse → Tilting beam bars (on its own); wait 8 bars at a time | Thin rods of colour, no white anywhere, separate from the source, low out over the crowd (never at the sky); 10 moves, each mirrored about the middle, the criss-cross crossing the same beams on both sides |
| 10f.13 | Ceiling: calm | Warehouse, a song through | The LED panels mostly still; a move happens now and then, slowly (several seconds to form), and the next only after it has finished |
| 10f.14 | Ceiling: height | Warehouse, from the crowd camera | The panels hang low over the crowd, under the lights, with the beams passing between them |
| 10f.15 | Ceiling looks | Warehouse, a song through | Night sky in quiet parts; in grooves and peaks now and then: fire across the panels, a colour per panel, panels in steps, panels dark |
| 10f.16 | Side chasers | Warehouse → Warehouse · side chasers | The LED lines along both side walls light up in a band running from the stage to the back and back; the rest dimmed |
| 10f.17 | Aerials never up | Warehouse, any cue | No moving-head beam points at the ceiling or the roof |
| 10f.18 | Homepage | Homepage, play a rap song in the playground (the warehouse) | Everything above on the homepage's warehouse too; the other two stages unchanged |
| 10f.20 | Ceiling drama | Warehouse, a song through | The ceiling moves most of the time; in its big moves (one line coming down, random panels dropping, the build's valley, a breakdown) the panels come down to just over the crowd's raised hands |
| 10f.21 | Desert odd/even | Desert, a cue with odd/even (alternate) | Only the front and back aerial trusses, their beams interleaved (a criss-cross); the middle truss off; the left half the mirror of the right |
| 10f.22 | Every cue once | Mainstage and desert, a full song | Every one of the stage's own cues plays at least once (the mainstage's 16, the beam wipe, the four side-tower cues); fewer repeats |
| 10f.23 | Circles | Mainstage and desert, a song's circle | Every beam traces a circle for about 16 s (it used to last one cue); on the desert the floor circles stay up over the crowd |
| 10f.24 | No countdown | Every stage, builds | No 4-3-2-1 countdown on any screen |
| 10f.25 | Laser top shot | Mainstage, a moment with every laser on (floor and towers) | The camera goes up to the top of the stage, a little high (under the crown), looking at the lasers sweeping up and down |
| 10f.26 | New rap songs | Play Ashke and Love Dose (rap, the warehouse) | Titles and artists right; the lights pulse on every beat (Love Dose on every kick: 140 BPM); Love Dose's verses lit as grooves, not breakdowns |
| 10f.19 | Frame rate | Each stage, a peak, FPS on | Note the number on the Iris Xe (target 56-60); turn fixtures off one by one to see what each costs |

## 10g. The look, the walk and the effects switch (Dec 2026)

Production build (`npm run build`, `npm start`). Headphones for the sound checks.

| # | Check | Steps | Expected |
|---|---|---|---|
| 10g.1 | Opening shot | Open the homepage in a fresh tab, wait for the loading screen to go | The camera starts high over the grounds and sweeps down to the gate (about 6 s); scrolling during it stops it; with `?song=` or "reduce motion" it doesn't play |
| 10g.2 | Walk in | Play a song, press 4 (or Walk) | The camera flies up over the crowd and lands in it at head height; a hint says how to walk |
| 10g.3 | Walking | WASD / arrows, drag; on a phone the joystick | It walks and turns; S walks back (no strobe) |
| 10g.4 | The barrier | Walk to the front, and to the front corners, on every stage (the live stage, warehouse, desert, mainstage) | It stops just behind the barrier, never past it or round its ends |
| 10g.5 | Sound by position | Walk from the barrier to the back, then to each side; turn away from the stage | Strong bass at the barrier, as mixed in the middle, thinner and quieter at the back; panned towards the stage; a little duller facing away; back to normal on leaving Walk |
| 10g.6 | Subwoofers | Walk to the barrier, look down, then walk back | The subs' fronts show a little at the barrier, fading as you walk back |
| 10g.7 | Effects switch | Effects: Full / Light in the song panel and on `/lab/<stage>`; reload | Light: no laser glow, puddles, clouds or horizon festival, fringing, grain or shake; the choice is remembered |
| 10g.8 | Focus | `/lab/desert` and `/lab/warehouse` → Every cue in the shows → Focus · two colours | The beams meet without a white blob; the mainstage looks as before |
| 10g.9 | Desert side screens | `/lab/desert?look=Peak` | Three beams on each side screen's top (one at the outer corner) firing out at the audience |
| 10g.10 | Frame rate | Each stage, a peak, FPS on, Full and Light | Note both numbers |

## 10h. A calmer look, the smaller song panel and the opening shot (Dec 11, 2026)
1. **Opening shot**: open `/` in a fresh tab. The camera starts high behind the grounds with all three stages lit
   (the mainstage and the desert playing, beams up), sweeps down to the gate, and only then does "Welcome to
   StageVerse" fade in (about 7 s after the loading screen). Before, the card showed during the flight.
2. **Arrow keys**: under "Find events" the hint reads "Scroll or press ↑ ↓ to move through the show". Press ↓ and ↑:
   the sections change. Hover the up and down buttons by the section dots: tooltips "Previous section (↑ key)" and
   "Next section (↓ key)".
3. **Song panel**: play any song. The panel at the bottom is two slim rows (title, view chips, time, More, stop; a
   thin timeline). Leave the mouse still for 4 s: it fades to half. Move the mouse: back to full. "More" opens
   Effects, Link, Poster, How it works and the CO2/Confetti/Strobe hold buttons above it.
4. **Style**: open each page (`/about`, `/explore`, an event, the dashboards of every role). Buttons keep the
   amber-to-pink gradient; headings are in Big Shoulders (crew pages: Anton, text in IBM Plex Sans); the warehouse
   walls are black panels with light-tile strips; the About numbers are 4 / 12 / 173 / 4; panels are solid, not
   frosted; no glow around buttons or text; nothing zooms on hover; labels are in sentence case (the lighting desk
   and mono console labels keep capitals); no purple accents (category tags keep their colours).
5. **Text**: `/about` has the new copy (no "Rhythm of Life", "heartbeat", "meta-layer"); the homepage promo says
   "Run your event from one timeline"; the tab title reads "StageVerse: concerts for fans, artists, organizers and
   crew"; `/analysis` shows "No reviews yet" instead of invented reviews; adding a guest, voting in a poll and the
   guestlist notifications have no emoji.
6. **Unchanged on purpose**: the stock photos, the black fades over pictures, live/loading/warning pulses.

## 10i. The cinema finish for stronger machines and the new welcome card (Dec 12, 2026)
1. **Welcome card**: open `/` in a fresh tab and wait for the opening flight to land. A smaller card sits bottom
   left over a dark fade: "GATES OPEN · 4 STAGES · 12 SHOWS", "Welcome to StageVerse", one line of text, "Walk in"
   (moves to the next section) and "Find events", and the arrow-key hint. The gate and the stage stay in view. On a
   phone the card fills the bottom of the screen.
2. **Cinema finish (god rays, background blur, smoother edges)**: on by default on the top quality tier (a
   discrete graphics card, not a phone) with Effects: Full. To see it on any machine, open `/?quality=high&fps=1`;
   to compare, `/?quality=off&fps=1`. The yellow readout in the bottom-left corner shows the frame rate, the
   quality (high or normal) and the resolution (2x or 1x).
   - smoother edges: the truss bracing and thin lines are cleaner at 2x;
   - god rays: soft shafts spread out from the bright logo and text on the main LED wall, stronger when the wall
     is lit up, none at the stages on the grounds;
   - background blur: play a song; when the show camera comes close to the stage (closer than about 30 m) the
     background softens and the performer stays sharp. None in wide shots, Walk or the artist's view.
   - colours: the blacks stay black and the colours stay as deep as with the finish off (compare the same moment
     with the desk switch below).
3. **The switch on the desk**: with the finish running, open the Lighting desk; in RIG, "Cinema finish: on"
   with the line "God rays, background blur and smoother edges. For a smoother frame rate, turn this off." Click
   it: the picture drops to the normal finish at once and the frame rate goes up. Reload: the choice is kept.
   On a machine that does not run the finish (`/?quality=off`, or a laptop on the normal tier) the switch is not
   shown at all.
4. **Slow machines**: without `?quality=high` the finish turns itself off if the frame rate drops (the same
   step-down as before). `?quality=high` keeps it on even when slow, for testing only.

## 10j. Mainstage fin cues and softer god rays (Dec 12, 2026)
1. **Fin cues on the test page**: open `/lab/mainstage?visual=finrandom&look=Calm&view=house&panel=0`. The twelve
   LED fins light at random, a new pick on the beat, in the show's two colours; the wall between them dims. Then
   `?visual=finoddeven&...`: every other fin lit in one colour, then the others in the other colour, turning about
   every two seconds.
2. **In a song**: play an EDM, rap or Bollywood song on the mainstage (the playground at the mainstage). In the
   big parts the fins take turns between the swap, the random fins and odd/even; in an EDM groove too. Never on
   the desert stage.
3. **By hand**: open the Lighting desk → MAINSTAGE FINS: Auto (the song's choice), Random, Odd / even, Swap.
   The chosen button lights; Resume show hands it back to the song.
4. **God rays**: with `/?quality=high`, the shafts off the LED wall's logo are softer than before (0.25, was 0.35).

## 10k. Fins by their real shape, and the security fixes (Dec 12, 2026)
1. **Fins**: `/lab/mainstage?visual=finoddeven&look=Calm&view=house&panel=0`: every other fin lights whole,
   following its lean, then the others; the wall's edge stays dark. Same with `visual=finrandom` and `finswap`.
2. **Headers**: in the browser's dev tools (Network, the page request) the response has X-Frame-Options: DENY,
   X-Content-Type-Options: nosniff, Referrer-Policy and Permissions-Policy, and no X-Powered-By.
3. **Contact form**: `/contact` still sends a normal message. A bad email shows "Invalid email". Send 4 quickly:
   the 4th says "Too many requests".
4. **Tickets**: as a fan, buy 1 to 10 tickets as before; the order works and the count goes up.

## 10l. Fin chaser, more colours and the screen strobe (Dec 12, 2026)
Open the mainstage test page with only the washes on, so the screens are easy to see:
`/lab/mainstage?visual=<name>&look=Calm&view=house&panel=0&only=wash`
1. `visual=finchase`: one fin at a time runs from the wall outward on both sides, then back in, with a fading tail;
   a new colour each way.
2. `visual=finrandom`, `finoddeven`, `finswap`: the fins now use six colours (the show's two and each turned round
   the colour wheel), not only two; odd/even and the swap move to new colours every turn or bar.
3. `visual=screenstrobe`: every screen (wall, crown, fins) flashes on the beat, white and the palette's colours in
   turn, one flash a beat.
4. **In a song**: play any song (demo or uploaded, any genre) on the mainstage. Peaks use all the fin cues, builds
   and grooves the chaser, breakdowns and quiet parts none. Every 32 beats the screen colours turn to a new pair.
   At a peak, the last 2 beats of each 32-beat phrase strobe the screens (on every stage).
5. **Desk**: Lighting desk → SCREENS · MAINSTAGE FINS: Auto, Random, Odd / even, Swap, Chase, Strobe.

## 10m. The strobe lights fire with the screen strobe (Dec 12, 2026)
1. Play Goosebumps on the mainstage (or `/lab/mainstage?song=goosebumps&t=55&view=house`). At 0:58, 1:12, 1:27,
   2:26, 2:40, 3:24 and 3:39 the screens strobe for about a second: the strobe lights flash with them, once on
   each beat, in step (not the fast ~12-a-second strobe).
2. Any other song: the same at the end of each 32-beat phrase in its peaks (every demo has them; never on a drop).

## 10n. Screens match the lights, camera keys tip, clear bass up front (Dec 12, 2026)
1. Mainstage, any song: the fin cues and the screen strobe only use colours the lights are showing (the beams' two,
   the wash, their blend, and lighter versions of them); no more yellow/green fins under cyan/magenta beams.
2. Start a song on a computer: about 1.5 s later a tip at the top says "Change the camera: 1 Show 2 Audience
   3 Artist 4 Walk" for 10 s. Press a number (or ×) and it goes, and doesn't come back on this browser
   (localStorage `sv-view-keys`; delete it to see it again). The view buttons show their numbers. Not on phones.
3. Walk view (4), walk right up to the front of the stage with headphones: the kick and bass thump (60 Hz) is
   strong, but vocals and snares stay clear, no boom and no crackle; walk back to the middle and it goes flat.

## 10o. Desert odd/even, steadier aerials, the rectangle chaser (Dec 12, 2026)
1. Desert, a cue with odd/even (or the desk's alternate): all three aerial trusses play it, each beam the
   opposite of the one in front of and behind it (a chessboard from the crowd). The side towers alternate up
   each tower and between neighbouring towers (no longer the whole left side, then the whole right side).
   Warehouse: the wall lights alternate along each wall. The mainstage is unchanged.
2. Desert, grooves, builds and peaks: the aerial beams ride the sweep pointed out at the crowd, with a gentle lift
   (about 20 degrees up and down, was 40-60); circles still circle.
3. Desert, every song's peaks (an upload too): the pixel bars round the LED wall and the side screens play the
   rectangle chaser (a bright light with a tail running round each rectangle) and the rectangle effects in turn,
   8 bars each. To look at it on its own: `/lab/desert?look=Peak&ledMove=5&view=house` (6: the effects).
4. The screen strobe on every stage: the strobe lights flash with it (checked through each stage's own cues).

## 10p. Desert floor beams: off in circles, out at the crowd, a new floor solo (Dec 12, 2026)
1. Desert, any song with a circle (the "all in" peaks and the held circle; Goosebumps at 3:26): the floor beams
   fade out while it circles and come back after; only the aerials and side towers draw the circles.
2. Desert, every cue, the finale too: the floor beams point out over the crowd (from the artist view,
   `/lab/desert?look=Peak&only=floor&view=artist`), the beams under the side screens included (they used to
   rest 52 degrees up and reach the sky).
3. Desert, a song's floor solo ("Solo · floor"): the floor beams fan out and close in on the beat, odd and even
   taking turns, instead of the chase that read as circling. The mainstage is unchanged.

## 11. Automated tests (Git Bash)

Run from the project folder (`cd /d/Projects/stageverse`). None of these touch your real database: the tests start an in-memory MongoDB (the first run downloads a ~100 MB `mongod` binary and caches it) and mock every AI provider.

```bash
# Everything: 544 tests in 46 files, a few minutes
npm test

# Watch mode while editing (re-runs affected tests on save)
npm run test:watch

# Coverage report (summary in the terminal, full HTML report in coverage/index.html)
npm run test:coverage

# One area at a time
npx vitest run tests/security/authz-matrix.test.js    # who may do what on every route (SEC-03)
npx vitest run tests/security/socket.test.js          # live-show socket auth, rooms, typed protocol (SEC-02, BUG-05, UPG-02)
npx vitest run tests/unit/show.test.js                # homepage show: song analysis on a synthetic click track, cue engine (UPG-04)
npx vitest run tests/unit/genres.test.js              # genre analysis on synthetic pop, rap and Bollywood songs
npx vitest run tests/unit/grandma3.test.js            # grandMA3 patch export
npx vitest run tests/security/voting.test.js          # one fan one vote, 20 concurrent votes (SEC-04, BUG-04)
npx vitest run tests/security/predictions.test.js     # prediction scoring and locking (SEC-05)
npx vitest run tests/security/events.test.js          # event short ids, new-venue shows (BUG-09, BUG-14)
npx vitest run tests/security/tasks.test.js           # production tasks (BUG-08)
npx vitest run tests/security/regex.test.js           # special characters in search and titles (SEC-08)
npx vitest run tests/security/validation.test.js      # request body schemas (VAL-01)
npx vitest run tests/security/abuse.test.js           # rate limits, signup/login rules, /me (SEC-06, SEC-09, BUG-11)
npx vitest run tests/security/errors.test.js          # 401/403/404 instead of 500 (ERR-01)
npx vitest run tests/security/proxy.test.js           # page access by role, /api/health
npx vitest run tests/security/patch.test.js           # AI patch route end to end (UPG-03)
npx vitest run tests/security/ai-fallback.test.js     # every AI feature still answers when all providers are down
npx vitest run tests/unit                              # pure logic: scoring, polls, DMX allocator (incl. property tests), LLM chain

# A single test by name
npx vitest run -t "20 simultaneous votes"

# Lint (CI fails on any error) and production build
npm run lint
npm run build

# Performance benchmark (writes bench/results/live-run.json)
npm run bench
BENCH_LABEL=mytest npm run bench                       # writes bench/results/live-mytest.json

# AI patch eval: these make REAL API calls with your keys
npm run eval:patch -- --fake                           # harness self-check, no API calls
npm run eval:patch -- --provider groq --cases cases-heldout.json --no-legacy --rpm 10   # the 10 held-out cases (~10 calls, 1 min)
npm run eval:patch -- --rules --no-legacy --cases cases-heldout.json   # the offline rule reader on them, no API calls
npm run eval:patch -- --provider groq                  # ~65 Groq calls, ~15 min at the default 5/min pace
npm run eval:patch -- --provider groq --rpm 20         # faster, if your Groq limits allow
npm run eval:patch -- --model gemini-3.5-flash-lite    # Gemini (free tier: 20 requests/day per model)

# Dependency audit (expect 1 known, unreachable advisory: xlsx)
npm audit --omit=dev
```

Same as CI runs on every push (`.github/workflows/ci.yml`):

```bash
npm ci && npm run lint && npm run test:coverage && npm run build
```

---

**Not covered here:** ticketing (purchase, tickets, inventory) is parked; see "Parked: Ticketing" in [`UPGRADE_PLAN.md`](../UPGRADE_PLAN.md). The ticket widget's crash (BUG-01) still exists by design until that work resumes.

## 10q. Slow-song sway, the filming crowd and the story preview
| # | What | How | Expect |
|---|------|-----|--------|
| 10q.1 | Slow songs sway | Play *Yellow*, *Closer*, *Band4Band* or *Karan Aujla*; stay in a peak, view Audience (key 2) | The crowd leans and sways side to side (one left and one right per four beats, rolling across), with only a small bob; no jumping |
| 10q.2 | Fast songs still jump | Play *Goosebumps* in a peak | Jumping as before, no sway |
| 10q.3 | Filming crowd | Any song, any stage, in a peak, Audience view | About a third of the crowd has both arms up and forward with a small bright phone screen; they lower again when the peak ends |
| 10q.4 | Story preview | During a song, `Story` next to `Poster` | A 9:16 phone shows the middle of the live stage with the story's progress bar, "your.name", "Send message", and the song as a sticker; Esc closes it |
| 10q.5 | Save the picture | `Save story picture` | A 1080 x 1920 JPEG with the song sticker |

## 10r. Phone strobes (switched off) and venue sound
The phone rooms are hidden: rows 10r.1 to 10r.9 only apply with `NEXT_PUBLIC_FEATURE_PHONE_ROOMS=on` (rebuild), a laptop and a phone on the deployed site. 10r.10 applies as normal.
| # | What | How | Expect |
|---|------|-----|--------|
| 10r.1 | The lobby | Play panel: tick **Invite phones**, click a demo song | Full screen; on a wide screen the QR code is on the left and the code, "0 phones joined", **Start the show** and **Cancel** on the right (stacked on a narrow one); everything fits without scrolling; scrolling or the arrow keys behind it do nothing; Cancel returns to the same place on the page and closes the room |
| 10r.2 | A phone joins | Scan the code | A flashing warning and a join button; nothing flashes before the tap; then "Waiting for the host"; the laptop says "1 phone joined" |
| 10r.3 | Start | Press **Start the show** | Both screens count down 3-2-1 together, the song starts, the phone flashes on the beat in the show's colours |
| 10r.4 | Sync | Hold two phones side by side | They flash together (within a frame or two) and with the music |
| 10r.5 | Leave and rejoin | Lock a phone for 20 s, or close the page and reopen the link, in the middle of the song | It joins again, and flashes on the same beat as the others (no countdown) |
| 10r.6 | Late joiner | A new phone scans the code after the start | Warning, join, then straight into the beat |
| 10r.7 | Your own song | Upload a song, wait for the analysis, **Start the show** | Same lobby; the phones flash to your song's beats |
| 10r.8 | The end | Let the song finish, or stop it | The phones say "That was the show" and the room closes (the link says "This room has closed") |
| 10r.9 | Not too fast | Use a fast song (170+ BPM) | The phone flashes on every second beat, never more than three a second |
| 10r.10 | Echo | Walk to the Warehouse (the stage arrows), play a rap song with headphones, then the same song on the live stage | A little echo and a short tail in the warehouse only; every other stage sounds dry. There is no switch on screen |
