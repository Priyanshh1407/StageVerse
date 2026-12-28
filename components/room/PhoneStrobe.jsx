'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { clockOffset, flashAt, normaliseCode, offsetSample, songTime, strobeBeats } from '@/lib/room';
import { prepareSongShow, sampleSongShow } from '@/lib/show/timeline';

// The phone: scanned from the host's QR code. It joins, waits in the lobby, and after the host's Start it flashes
// on every beat of the song (full screen, in the show's colours). The beat is worked out from the phone's own clock,
// corrected by the server's time on every poll, so it keeps flashing if the signal drops and a phone that joins
// late, or comes back, lands on the same beat. Docs: docs/phone-strobes.md.

const POLL_MS = 2500;
const FLASH_S = 0.14;
const ID_KEY = 'sv-phone-id';

const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));

function phoneId() {
    try {
        let id = localStorage.getItem(ID_KEY);
        if (!id) {
            id = Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 16);
            localStorage.setItem(ID_KEY, id);
        }
        return id;
    } catch {
        return Math.random().toString(36).slice(2, 18).padEnd(16, 'x');
    }
}

export default function PhoneStrobe({ code: rawCode }) {
    const code = normaliseCode(rawCode);
    const [step, setStep] = useState('warning'); // warning, live
    const [room, setRoom] = useState(null);
    const [problem, setProblem] = useState(null); // closed, or null
    const [offline, setOffline] = useState(false);
    const [text, setText] = useState({ big: '', small: '' });
    const view = useRef(null);
    const data = useRef({ offset: 0, samples: [], room: null, beats: null, prepared: null, loadedFor: null });

    const poll = useCallback(async () => {
        const sent = Date.now();
        try {
            const res = await fetch(`/api/room/${code}`, { cache: 'no-store' });
            const received = Date.now();
            if (res.status === 404) {
                // closed: if the song is still running, carry on flashing from the clock; otherwise it is over
                const d = data.current;
                if (d.room?.startAt && songTime(d.room.startAt, Date.now() + d.offset) < d.room.duration) setOffline(true);
                else setProblem('closed');
                return;
            }
            if (!res.ok) throw new Error('poll');
            const next = await res.json();
            const d = data.current;
            d.samples.push(offsetSample(sent, received, next.serverNow));
            d.offset = clockOffset(d.samples);
            d.room = next;
            setRoom(next);
            setOffline(false);
        } catch {
            setOffline(true); // keep flashing from the phone's own clock
        }
    }, [code]);

    // Join (from the button: it needs a tap), then poll
    const join = async () => {
        setStep('live');
        try {
            await fetch(`/api/room/${code}/join`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: phoneId() }) });
        } catch { /* the polls will show the problem */ }
        try { await navigator.wakeLock?.request('screen'); } catch { /* not allowed: the screen may dim */ }
        poll();
    };
    useEffect(() => {
        if (step !== 'live') return undefined;
        const timer = setInterval(poll, POLL_MS);
        // a locked phone releases the screen lock: take it again when the page is back, and poll at once
        const back = () => {
            if (document.visibilityState !== 'visible') return;
            poll();
            navigator.wakeLock?.request('screen').catch(() => {});
        };
        document.addEventListener('visibilitychange', back);
        return () => { clearInterval(timer); document.removeEventListener('visibilitychange', back); };
    }, [step, poll]);

    // The song's beats (a demo song: its show file; an uploaded one: from the room), once the room is known
    useEffect(() => {
        const d = data.current;
        if (!room || d.loadedFor === room.code) return;
        d.loadedFor = room.code;
        (async () => {
            try {
                if (room.slug) {
                    const json = await (await fetch(`/shows/${room.slug}.show.json`)).json();
                    d.prepared = prepareSongShow(json);
                    d.beats = strobeBeats(json.beats ?? []);
                } else {
                    const { beats } = await (await fetch(`/api/room/${room.code}/beats`)).json();
                    d.beats = strobeBeats(beats ?? []);
                }
            } catch {
                d.loadedFor = null; // try again on the next poll
            }
        })();
    }, [room]);

    // The flashing, every frame, from the clock
    useEffect(() => {
        if (step !== 'live') return undefined;
        let frame;
        let last = '';
        const tick = () => {
            const d = data.current;
            const el = view.current;
            const r = d.room;
            let label = null;
            let bg = 'rgb(0,0,0)';
            if (el && r) {
                if (r.status === 'lobby') {
                    label = { big: 'Waiting for the host', small: 'Keep this page open. It starts when the host presses Start.' };
                } else if (r.startAt) {
                    const t = songTime(r.startAt, Date.now() + d.offset);
                    if (t < 0) label = { big: String(Math.ceil(-t)), small: 'Get ready' };
                    else if (t > r.duration + 2) label = { big: 'That was the show', small: 'Thanks for lighting it up.' };
                    else if (d.beats) {
                        const f = flashAt(d.beats, t, FLASH_S);
                        if (f > 0) {
                            // colours from the show's own cues when it has them (a demo song), else the room's two
                            const look = d.prepared ? sampleSongShow(d.prepared, t).look : null;
                            const a = hexToRgb(look?.colorA ?? r.colorA);
                            const b = hexToRgb(look?.colorB ?? r.colorB);
                            const tint = mix(a, b, 0.5 + 0.5 * Math.sin(t * 0.7));
                            const strength = look?.crowd !== undefined ? 0.4 + 0.6 * look.crowd : 0.85;
                            bg = `rgb(${mix([0, 0, 0], mix(tint, [255, 255, 255], 0.55), f * strength).join(',')})`;
                        }
                        label = { big: '', small: '' };
                    } else label = { big: 'Getting the song ready', small: '' };
                }
            }
            if (el) {
                el.style.background = bg;
                const key = label ? `${label.big}|${label.small}` : '';
                if (key !== last) { last = key; setText(label ?? { big: '', small: '' }); }
            }
            frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [step]);

    if (step === 'warning') {
        return (
            <main className="flex min-h-dvh flex-col items-center justify-center gap-5 bg-black px-6 text-center text-white">
                <p className="font-mono text-xs tracking-[0.3em] text-[#ffb000]">STAGEVERSE · ROOM {code}</p>
                <h1 className="text-3xl font-black">Turn your phone into a strobe.</h1>
                <p className="max-w-xs text-sm text-slate-300">When the host starts the show, your screen flashes to the beat of the song, in the show&apos;s colours. Turn the volume and brightness up and hold it up.</p>
                <p role="alert" className="max-w-xs rounded-lg border border-amber-400/60 bg-amber-400/10 px-4 py-3 text-sm font-semibold text-amber-200">
                    Warning: this page flashes brightly. It can trigger seizures in people with photosensitive epilepsy. Do not join if that could affect you.
                </p>
                <button type="button" onClick={join} className="min-h-12 w-full max-w-xs rounded-xl bg-white px-6 text-base font-bold text-black">I understand, join the show</button>
            </main>
        );
    }

    if (problem === 'closed') {
        return (
            <main className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-black px-6 text-center text-white">
                <h1 className="text-2xl font-black">This room has closed.</h1>
                <p className="text-sm text-slate-300">The show is over, or the host closed it. Ask for a new code at the next show.</p>
            </main>
        );
    }

    return (
        <main ref={view} className="relative flex min-h-dvh flex-col items-center justify-center bg-black px-6 text-center text-white" aria-live="polite">
            {room && <p className="absolute left-4 right-4 top-4 truncate text-xs text-white/70 mix-blend-difference">{room.title}{room.artist ? ` · ${room.artist}` : ''}</p>}
            {text.big && <p className="text-5xl font-black mix-blend-difference">{text.big}</p>}
            {text.small && <p className="mt-3 max-w-xs text-sm text-white/80 mix-blend-difference">{text.small}</p>}
            {!room && <p className="text-sm text-white/70">Joining the room…</p>}
            {offline && <p className="absolute bottom-4 text-xs text-white/70 mix-blend-difference">Reconnecting… still flashing from your clock</p>}
        </main>
    );
}
