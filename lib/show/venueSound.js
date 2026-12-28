// How each venue sounds (components/home/show/spatialAudio.js builds it from these numbers): the song is played
// through a little of the room it is in. Keys are the play stages' (components/home/show/tour.js PLAY_STAGES).
//   reverb  the room's tail: seconds long, how fast it dies away (higher = faster), how much of it is mixed in (wet),
//           a short gap before it starts (preDelay, s) and where its treble is rolled off (damp, Hz)
//   slap    a distant echo off something far away: its delay (s), how much feeds back, and how much is mixed in (wet)
// Everything is a small amount: the room is something you feel more than hear, and the bass never goes into it.

// Only the warehouse has a room, and a little one: the other stages sound as the song does.
export const VENUE_SOUND = {
    // the warehouse: concrete, a short bright tail and a faint flutter echo
    organizer: {
        label: 'Warehouse echo',
        reverb: { seconds: 2.2, decay: 2.8, wet: 0.13, preDelay: 0.02, damp: 5600 },
        slap: { time: 0.19, feedback: 0.2, wet: 0.05 },
    },
};

// Rooms made for the other stages, kept for later and switched off (not in VENUE_SOUND, so nothing uses them)
export const SPARE_VENUES = {
    artist: {
        label: 'Arena',
        reverb: { seconds: 1.7, decay: 3.0, wet: 0.1, preDelay: 0.02, damp: 7500 },
    },
    fan: {
        label: 'Open air',
        slap: { time: 0.42, feedback: 0.12, wet: 0.05 },
    },
};

/** The profile for a play stage, or null (the live stage, and any stage not listed, has no room: it sounds as it did). */
export const venueFor = (stageKey) => VENUE_SOUND[stageKey] ?? null;

/**
 * More of the room the further back you stand (the walk's 0..1 distance), up to double at the back.
 * `far` is 0 at the front; the front of the room sounds as the profile says.
 */
export const roomAmount = (far) => 1 + Math.min(1, Math.max(0, far));

/**
 * A reverb tail as stereo noise that dies away: `length` seconds, `decay` the steepness of the fall. `random` is
 * injectable so a test can use fixed numbers. Returns two Float32Arrays (left, right) of `rate * length` samples.
 */
export function impulseResponse(length, decay, rate, random = Math.random) {
    const n = Math.max(1, Math.floor(rate * length));
    const left = new Float32Array(n);
    const right = new Float32Array(n);
    for (let i = 0; i < n; i++) {
        const fall = Math.pow(1 - i / n, decay);
        left[i] = (random() * 2 - 1) * fall;
        right[i] = (random() * 2 - 1) * fall;
    }
    return [left, right];
}
