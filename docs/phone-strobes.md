# Phone strobes (version one)

**Status: built and tested, but switched off.** The phone screen is too weak a light to be worth showing, so the
"Invite phones" tick-box is hidden. To see it again set `NEXT_PUBLIC_FEATURE_PHONE_ROOMS=on` and rebuild. The room
API and the `/join/CODE` page stay in the code. The phone screens may find a better job later (see the ideas file in
`private/`).

People scan a QR code on the host's screen and their phones flash to the beat of the song, in the show's colours.
It polls (no sockets), needs no login, and works with demo songs and with songs the host uploaded.

## Testing it on your own computer

The QR code points at the address the host's page was opened on. On `localhost` a phone cannot reach it ("site can't be
reached"), and the lobby says so. Either use the live site (the room and the phone page must be on the same site), or
open the dev server by this computer's network address on the same wifi (for example `http://192.168.1.20:3000`, and
allow it through the firewall), so the code points at that.

## The flow

1. On the homepage, in the play panel, tick **Invite phones**, then click a demo song, or upload your own and wait for
   the analysis, then click **Start the show**.
2. The page goes full screen and shows a QR code, the 5-letter room code, the link, and how many phones have joined.
3. Phones scan it. Each phone first shows a flashing warning and a "I understand, join the show" button. Nothing flashes
   before that tap. Then it waits ("Waiting for the host").
4. The host presses **Start the show**. Every screen counts down 4 seconds from the same start time, the song begins on
   the host's screen, and the phones start flashing on the beat.
5. Phones can join at any time until the song ends plus 5 minutes. A phone that was closed, or lost signal, picks up
   where the song is now on its next poll and lands on the same beat.
6. The song ends (or the host stops it): the room is closed. Phones show "That was the show".

## How the sync works

- Nothing is sent per beat. The phone knows the song (a demo song's show file, or an uploaded song's beat list from the
  room) and when it started (server time).
- Each poll (every 2.5 seconds) returns the server's clock. The phone takes the round trip, halves it, and keeps the
  middle of the last 8 offsets, so one slow reply does not move its clock.
- Between polls the phone works the beat out from its own clock (`lib/room.js`: `songTime`, `flashAt`). If polls fail,
  it keeps flashing and shows "Reconnecting".
- The flash is 0.14 s, one per beat, and never more than about three a second (a very fast song flashes every second
  beat), the limit usually given for flashing that can affect photosensitive people. There are no calmer options in
  version one: the phone page warns before joining instead.

## The server

- `POST /api/room` opens a room (demo song: `slug`; uploaded song: `beats`, up to 4000, seconds) and returns the code
  and a **host key**, kept on the host's page only. Limited to 5, then 1 a minute per IP.
- `GET /api/room/CODE` is what phones poll: status, song, start time, joined count, server time. Cached 1 second at the
  CDN (`s-maxage=1`) so many phones do not each reach the database.
- `PUT /api/room/CODE` with the host key: `start` (the show begins 4 seconds later; pressing twice changes nothing) or
  `close`.
- `POST /api/room/CODE/join` adds a phone's random id once, so reloading counts nothing twice. The count is of phones
  that **joined**, not of phones still connected: a phone that left stays counted.
- `GET /api/room/CODE/beats` is an uploaded song's beats, read once by each phone (cached 60 seconds).
- Rooms are deleted by a database TTL index: an hour at most while waiting in the lobby, then the song's length plus
  5 minutes from the start. A finished room answers "closed" even before the database removes it.
- Nothing about a person is stored: a phone is a random id. Hosts and phones need no account.
- Limits to know: the rate limiter is in memory per server instance (see `lib/rateLimit.js`); the room's own limits
  (2000 phones, TTL, body size) hold regardless.

## Venue sound (same release)

The song is heard through a little of the room it plays in (`lib/show/venueSound.js`). It is always on and there is no
switch to see (`NEXT_PUBLIC_FEATURE_VENUE_SWITCH=on` shows the tick-box again):

- **Warehouse**: a short, bright concrete tail (2.2 s) and a faint flutter echo, both quiet.
- **Every other stage**: nothing, as before. The arena and open-air rooms are kept in `SPARE_VENUES`, switched off.

In the Walk view the room grows the further back you stand (up to double). The bass never goes into the room. It works
for demo songs and uploaded songs (sound from this site or a file on the device), and does nothing for a stage with no
room.

## Not in version one

Uploaded-song colours come from the show's first cue (a demo song's phones follow its cues live); no sound on the phone;
no per-phone patterns (the wave and sparkle of the 3D crowd's wristbands); a count of phones still connected.
