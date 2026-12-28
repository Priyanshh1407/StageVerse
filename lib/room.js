import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

// Phone rooms: a host opens a room for a song, phones join by a short code and flash to the beat (docs/phone-strobes.md).
// The pure rules live here (codes, keys, how long a room lives, where in the song a phone is) so they can be tested
// without a database; the routes under app/api/room use them.

/** No 0/O, 1/I/L look-alikes. */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 5;
/** The host's Start sets the show to begin this long after it, so every phone can count down together. */
export const COUNTDOWN_MS = 4000;
/** A room is kept for the song's length plus this, from the start (and an hour at most while it waits in the lobby). */
export const AFTER_SONG_S = 5 * 60;
export const LOBBY_MAX_S = 60 * 60;
export const MAX_DURATION_S = 15 * 60;
export const MAX_BEATS = 4000;
export const MAX_PHONES = 2000;

export function makeCode(random = randomBytes) {
    const bytes = random(CODE_LENGTH);
    return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

/** What a typed code is compared as: upper case, no spaces or dashes. */
export const normaliseCode = (value) => String(value ?? '').toUpperCase().replace(/[\s-]/g, '');
export const isCode = (value) => new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`).test(value);

export function makeHostKey() {
    return randomBytes(24).toString('hex');
}
export const hashKey = (key) => createHash('sha256').update(String(key)).digest('hex');
export function keyMatches(key, hash) {
    if (typeof key !== 'string' || typeof hash !== 'string') return false;
    const a = Buffer.from(hashKey(key), 'hex');
    const b = Buffer.from(hash, 'hex');
    return a.length === b.length && timingSafeEqual(a, b);
}

/** When a room that is waiting in the lobby is deleted. */
export const lobbyExpiry = (now) => new Date(now + LOBBY_MAX_S * 1000);
/** When a room that has started is deleted: the song's length plus five minutes after its start. */
export const startedExpiry = (startAtMs, durationS) => new Date(startAtMs + (durationS + AFTER_SONG_S) * 1000);

/** Seconds into the song at server time `serverNowMs`: negative while the countdown runs. */
export const songTime = (startAtMs, serverNowMs) => (serverNowMs - startAtMs) / 1000;

/**
 * The phone's clock error: the server's time minus the phone's, from one poll (the phone sent at `sent`, got the reply
 * at `received`, the server said it was `serverNow` when it answered). The reply took about half the round trip.
 */
export const offsetSample = (sent, received, serverNow) => serverNow - (sent + (received - sent) / 2);

/** The middle of the last few samples, so one slow reply does not move the clock. */
export function clockOffset(samples, keep = 8) {
    const recent = samples.slice(-keep).sort((a, b) => a - b);
    return recent.length ? recent[Math.floor(recent.length / 2)] : 0;
}

/** The index of the last beat at or before `t` (-1 before the first). `beats` is in seconds, ascending. */
export function beatIndexAt(beats, t) {
    let lo = 0;
    let hi = beats.length - 1;
    let found = -1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (beats[mid] <= t) { found = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return found;
}

/** How far a flash has faded: 1 on the beat, 0 once `length` seconds have passed (or before the first beat). */
export function flashAt(beats, t, length = 0.14) {
    const i = beatIndexAt(beats, t);
    if (i < 0) return 0;
    const since = t - beats[i];
    return since >= length ? 0 : 1 - since / length;
}

/** Beats from the host, made safe to store: numbers in seconds, ascending, within the song, at most MAX_BEATS. */
export function cleanBeats(beats, durationS) {
    if (!Array.isArray(beats)) return [];
    const out = [];
    for (const b of beats) {
        if (typeof b !== 'number' || !Number.isFinite(b) || b < 0 || b > durationS + 1) continue;
        const v = Math.round(b * 1000) / 1000;
        if (out.length && v <= out[out.length - 1]) continue;
        out.push(v);
        if (out.length >= MAX_BEATS) break;
    }
    return out;
}

const HEX = /^#[0-9a-fA-F]{6}$/;
export const cleanColor = (value, fallback) => (typeof value === 'string' && HEX.test(value) ? value : fallback);

/** What a phone and the host's lobby are told about a room (never the key, the beats or the phone ids; the count is of phones that joined). */
export function publicRoom(room, serverNowMs = Date.now()) {
    return {
        code: room.code,
        status: room.status,
        title: room.title,
        artist: room.artist || '',
        slug: room.slug || null,
        duration: room.duration,
        colorA: room.colorA,
        colorB: room.colorB,
        startAt: room.startAt ? new Date(room.startAt).getTime() : null,
        phones: room.phoneCount ?? 0,
        serverNow: serverNowMs,
    };
}

/**
 * The beats that flash: at most one flash per beat, and never more than about three a second (a fast song flashes on
 * every second beat), the limit browsers and guidelines give for flashing that can affect photosensitive people.
 */
export const MIN_FLASH_GAP_S = 0.34;
export function strobeBeats(beats, minGap = MIN_FLASH_GAP_S) {
    const out = [];
    for (const b of beats) {
        if (!out.length || b - out[out.length - 1] >= minGap - 1e-9) out.push(b);
    }
    return out;
}

/** True for an address only this computer can open (a phone scanning a code that points at it gets "site can't be reached"). */
export function isLocalOrigin(origin) {
    try {
        const host = new URL(origin).hostname;
        return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1' || host.endsWith('.localhost');
    } catch {
        return false;
    }
}
