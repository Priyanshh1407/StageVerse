import { describe, it, expect, beforeEach } from 'vitest';
import { req, params } from '../helpers';
import { resetRateLimits } from '@/lib/rateLimit';
import {
    CODE_ALPHABET, CODE_LENGTH, COUNTDOWN_MS, AFTER_SONG_S, LOBBY_MAX_S, makeCode, isCode, normaliseCode, hashKey, keyMatches,
    isLocalOrigin, strobeBeats, startedExpiry, lobbyExpiry, songTime, offsetSample, clockOffset, beatIndexAt, flashAt, cleanBeats, cleanColor,
} from '@/lib/room';

const create = await import('@/app/api/room/route');
const room = await import('@/app/api/room/[code]/route');
const join = await import('@/app/api/room/[code]/join/route');
const beatsRoute = await import('@/app/api/room/[code]/beats/route');

describe('room codes and keys', () => {
    it('codes are 5 characters from an alphabet without look-alikes', () => {
        for (let i = 0; i < 200; i++) {
            const c = makeCode();
            expect(c).toHaveLength(CODE_LENGTH);
            expect(isCode(c)).toBe(true);
        }
        expect(CODE_ALPHABET).not.toMatch(/[0OIL1]/);
        expect(isCode('ABCD')).toBe(false);
        expect(isCode('abcde')).toBe(false);
    });
    it('a typed code is compared upper case without spaces or dashes', () => {
        expect(normaliseCode(' ab-c d2 ')).toBe('ABCD2');
    });
    it('the host key matches only itself', () => {
        const hash = hashKey('secret-key-123');
        expect(keyMatches('secret-key-123', hash)).toBe(true);
        expect(keyMatches('secret-key-124', hash)).toBe(false);
        expect(keyMatches(undefined, hash)).toBe(false);
    });
});

describe('how long a room lives', () => {
    it('is the song plus five minutes from its start, and an hour at most in the lobby', () => {
        expect(startedExpiry(1_000_000, 200).getTime()).toBe(1_000_000 + (200 + AFTER_SONG_S) * 1000);
        expect(lobbyExpiry(5_000).getTime()).toBe(5_000 + LOBBY_MAX_S * 1000);
    });
});

describe('where in the song a phone is', () => {
    it('is negative during the countdown and counts up from the start', () => {
        expect(songTime(10_000, 6_000)).toBe(-4);
        expect(songTime(10_000, 70_000)).toBe(60);
    });
    it('the clock error is the server time minus the phone time at the middle of the round trip', () => {
        expect(offsetSample(1000, 1200, 5100)).toBe(4000); // phone clock 4 s behind
        expect(clockOffset([4000, 4010, 9000, 3990, 4005])).toBe(4005); // one slow reply is ignored
        expect(clockOffset([])).toBe(0);
    });
    it('finds the beat and fades the flash', () => {
        const beats = [0.5, 1, 1.5, 2];
        expect(beatIndexAt(beats, 0.2)).toBe(-1);
        expect(beatIndexAt(beats, 1.2)).toBe(1);
        expect(beatIndexAt(beats, 99)).toBe(3);
        expect(flashAt(beats, 1)).toBe(1);
        expect(flashAt(beats, 1.07)).toBeCloseTo(0.5, 5);
        expect(flashAt(beats, 1.3)).toBe(0);
        expect(flashAt(beats, 0.1)).toBe(0);
    });
    it('a phone joining mid-song lands on the same beat as one that was there all along', () => {
        const beats = Array.from({ length: 200 }, (_, i) => 0.5 + i * 0.46);
        const startAt = 1_000_000;
        const now = startAt + 61_230; // 61.23 s into the song
        const early = flashAt(beats, songTime(startAt, now));
        const late = flashAt(beats, songTime(startAt, now + 0)); // (the same server time, whenever it joined)
        expect(late).toBe(early);
    });
});

describe('the join link', () => {
    it('knows an address a phone cannot open', () => {
        for (const o of ['http://localhost:3000', 'http://127.0.0.1:3401', 'http://[::1]:3000', 'http://dev.localhost:3000']) expect(isLocalOrigin(o), o).toBe(true);
        for (const o of ['https://stage-verse.vercel.app', 'http://192.168.1.20:3000', 'https://example.com', 'nonsense']) expect(isLocalOrigin(o), o).toBe(false);
    });
});

describe('flashing safely', () => {
    it('flashes every beat of a normal song and every second beat of a very fast one, never above three a second', () => {
        const at = (bpm) => Array.from({ length: 400 }, (_, i) => (i * 60) / bpm);
        expect(strobeBeats(at(128))).toHaveLength(400);
        for (const bpm of [60, 100, 128, 150, 174, 200, 240]) {
            const s = strobeBeats(at(bpm));
            for (let i = 1; i < s.length; i++) expect(s[i] - s[i - 1]).toBeGreaterThanOrEqual(0.34 - 1e-6);
            expect(s.length / (s[s.length - 1] || 1)).toBeLessThanOrEqual(3);
        }
        expect(strobeBeats(at(240)).length).toBeLessThan(400);
    });
});

describe('cleaning what a host sends', () => {
    it('keeps ascending seconds inside the song, rounded, and drops junk', () => {
        expect(cleanBeats([0.5, 0.5, 0.4, 1.23456, 'x', NaN, -1, 5000, 2], 100)).toEqual([0.5, 1.235, 2]);
        expect(cleanBeats(undefined, 100)).toEqual([]);
        expect(cleanBeats(Array.from({ length: 9000 }, (_, i) => i * 0.01), 100000)).toHaveLength(4000);
    });
    it('colours are 6-digit hex or the fallback', () => {
        expect(cleanColor('#ff00aa', '#000000')).toBe('#ff00aa');
        expect(cleanColor('red; background:url(x)', '#000000')).toBe('#000000');
    });
});

describe('the room routes', () => {
    beforeEach(() => resetRateLimits());
    const open = async (body = { title: 'Yellow', artist: 'Someone', slug: 'yellow', duration: 200 }) => {
        const res = await create.POST(await req('POST', '/api/room', { body }));
        return { res, data: await res.json() };
    };

    it('opens a room, lets phones join once each, and counts them', async () => {
        const { res, data } = await open();
        expect(res.status).toBe(201);
        expect(data.hostKey).toBeTruthy();
        const code = data.code;
        for (const id of ['phoneAAAA1', 'phoneBBBB2', 'phoneAAAA1']) {
            const j = await join.POST(await req('POST', `/api/room/${code}/join`, { body: { id } }), params({ code }));
            expect(j.status).toBe(200);
        }
        const state = await (await room.GET(await req('GET', `/api/room/${code}`), params({ code }))).json();
        expect(state).toMatchObject({ status: 'lobby', title: 'Yellow', slug: 'yellow', phones: 2 });
        expect(state.keyHash).toBeUndefined();
        expect(state.beats).toBeUndefined();
    });

    it('only the host can start it, it starts after the countdown, and pressing twice changes nothing', async () => {
        const { data } = await open();
        const { code, hostKey } = data;
        const wrong = await room.PUT(await req('PUT', `/api/room/${code}`, { body: { hostKey: 'not-the-key-at-all', action: 'start' } }), params({ code }));
        expect(wrong.status).toBe(403);
        const before = Date.now();
        const ok = await room.PUT(await req('PUT', `/api/room/${code}`, { body: { hostKey, action: 'start' } }), params({ code }));
        const started = await ok.json();
        expect(started.status).toBe('started');
        expect(started.startAt - before).toBeGreaterThanOrEqual(COUNTDOWN_MS - 50);
        const again = await (await room.PUT(await req('PUT', `/api/room/${code}`, { body: { hostKey, action: 'start' } }), params({ code }))).json();
        expect(again.startAt).toBe(started.startAt);
        // phones can still join after the start
        const late = await join.POST(await req('POST', `/api/room/${code}/join`, { body: { id: 'latecomer01' } }), params({ code }));
        expect(late.status).toBe(200);
    });

    it('closing deletes the room, and a bad code is a 404', async () => {
        const { data } = await open();
        const closed = await room.PUT(await req('PUT', `/api/room/${data.code}`, { body: { hostKey: data.hostKey, action: 'close' } }), params({ code: data.code }));
        expect(closed.status).toBe(200);
        expect((await room.GET(await req('GET', `/api/room/${data.code}`), params({ code: data.code }))).status).toBe(404);
        expect((await room.GET(await req('GET', '/api/room/nope'), params({ code: 'nope' }))).status).toBe(404);
        expect((await join.POST(await req('POST', '/api/room/ABCDE/join', { body: { id: 'phoneAAAA1' } }), params({ code: 'ABCDE' }))).status).toBe(404);
    });

    it('an expired room is closed even before the database removes it', async () => {
        const { data } = await open();
        const Room = (await import('@/models/Room')).default;
        await Room.updateOne({ code: data.code }, { expiresAt: new Date(Date.now() - 1000) });
        expect((await room.GET(await req('GET', `/api/room/${data.code}`), params({ code: data.code }))).status).toBe(404);
    });

    it('an uploaded song needs its beats, and they are kept off the phone poll but served once', async () => {
        const none = await open({ title: 'Mine', duration: 120 });
        expect(none.res.status).toBe(400);
        const beats = Array.from({ length: 40 }, (_, i) => 0.5 + i * 0.5);
        const { data } = await open({ title: 'Mine', duration: 120, beats, colorA: '#112233', colorB: 'not a colour' });
        const state = await (await room.GET(await req('GET', `/api/room/${data.code}`), params({ code: data.code }))).json();
        expect(state.slug).toBeNull();
        expect(state.colorA).toBe('#112233');
        expect(state.colorB).toBe('#ff2fd0');
        expect(state.beats).toBeUndefined();
        const served = await (await beatsRoute.GET(await req('GET', `/api/room/${data.code}/beats`), params({ code: data.code }))).json();
        expect(served.beats).toHaveLength(40);
    });

    it('checks what it is sent', async () => {
        expect((await open({ title: '', duration: 200, slug: 'yellow' })).res.status).toBe(400);
        expect((await open({ title: 'x', duration: 5000, slug: 'yellow' })).res.status).toBe(400);
        expect((await open({ title: 'x', duration: 200, slug: '../etc' })).res.status).toBe(400);
        const { data } = await open();
        const bad = await join.POST(await req('POST', `/api/room/${data.code}/join`, { body: { id: 'a b' } }), params({ code: data.code }));
        expect(bad.status).toBe(400);
    });

    it('limits how many rooms one visitor opens', async () => {
        let last;
        for (let i = 0; i < 7; i++) last = (await open()).res.status;
        expect(last).toBe(429);
    });
});
