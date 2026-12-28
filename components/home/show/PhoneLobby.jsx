'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Loader2, Play, Smartphone, X } from 'lucide-react';
import { isLocalOrigin } from '@/lib/room';

// The waiting room for a show with phones: opened when the host starts a song with "Invite phones" on. It opens a room
// (POST /api/room), shows its QR code and how many phones joined, and when the host presses Start the whole page counts
// down (the phones too: they read the same start time) and then the song plays. Docs: docs/phone-strobes.md.

const POLL_MS = 2000;

async function call(path, method, body) {
    const res = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Something went wrong');
    return data;
}

/** The two colours a phone uses when the song has no show file of its own (an uploaded song): the first cue's. */
const palette = (show) => {
    const look = show.cues?.find((c) => c.look?.colorA)?.look;
    return { colorA: look?.colorA, colorB: look?.colorB };
};

export default function PhoneLobby({ show, onGo, onCancel, onRoom }) {
    const [room, setRoom] = useState(null);        // { code, hostKey }
    const [qr, setQr] = useState('');
    const [phones, setPhones] = useState(0);
    const [error, setError] = useState(null);
    const [count, setCount] = useState(null);      // the countdown after Start
    const [starting, setStarting] = useState(false);
    const state = useRef({ gone: false, started: false });
    const link = room ? `${window.location.origin}/join/${room.code}` : '';
    // (a code that points at this computer only: a phone cannot open it)
    const localOnly = typeof window !== 'undefined' && isLocalOrigin(window.location.origin);

    // open the room once
    useEffect(() => {
        const s = state.current;
        s.gone = false;
        (async () => {
            try {
                const body = {
                    title: show.title || 'Your song',
                    artist: show.artist || undefined,
                    duration: Math.min(900, Math.max(10, Math.round(show.duration || 180))),
                    ...palette(show),
                    ...(show.demo && show.slug ? { slug: show.slug } : { beats: show.beats }),
                };
                const made = await call('/api/room', 'POST', body);
                if (s.gone) { call(`/api/room/${made.code}`, 'PUT', { hostKey: made.hostKey, action: 'close' }).catch(() => {}); return; }
                setRoom(made);
                onRoom?.(made);
            } catch (e) {
                setError(e.message);
            }
        })();
        return () => { s.gone = true; };
    }, [show, onRoom]);

    useEffect(() => {
        if (!room) return;
        QRCode.toDataURL(link, { width: 720, margin: 2, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } }).then(setQr).catch(() => setError('Could not draw the code'));
    }, [room, link]);

    // how many phones have joined
    useEffect(() => {
        if (!room) return undefined;
        const timer = setInterval(async () => {
            try {
                const data = await fetch(`/api/room/${room.code}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null));
                if (data) setPhones(data.phones);
            } catch { /* the next poll will */ }
        }, POLL_MS);
        return () => clearInterval(timer);
    }, [room]);

    const cancel = useCallback(() => {
        const s = state.current;
        if (s.started) return;
        if (room) call(`/api/room/${room.code}`, 'PUT', { hostKey: room.hostKey, action: 'close' }).catch(() => {});
        onCancel();
    }, [room, onCancel]);

    useEffect(() => {
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); cancel(); } };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [cancel]);

    const start = async () => {
        if (!room || starting) return;
        setStarting(true);
        try {
            const sent = Date.now();
            const data = await call(`/api/room/${room.code}`, 'PUT', { hostKey: room.hostKey, action: 'start' });
            const received = Date.now();
            // the server's clock now: the time it said, plus about half the round trip
            const serverNow = data.serverNow + (received - sent) / 2;
            const localStart = received + (data.startAt - serverNow);
            state.current.started = true;
            const tick = () => {
                const left = (localStart - Date.now()) / 1000;
                if (left <= 0) { onGo(); return; }
                setCount(Math.ceil(left));
                setTimeout(tick, Math.min(250, left * 1000));
            };
            tick();
        } catch (e) {
            setStarting(false);
            setError(e.message);
        }
    };

    // Side by side on a wide screen (the code on the left, everything else on the right); stacked, smaller, on a narrow
    // one. The code is sized by the screen's height too, so nothing falls off a short laptop screen.
    return (
        <div role="dialog" aria-modal="true" aria-label="Invite phones" className="absolute inset-0 z-40 overflow-y-auto bg-black text-white">
            {count !== null ? (
                <div className="grid min-h-full place-items-center">
                    <p className="text-[34vmin] font-black leading-none" aria-live="assertive">{count}</p>
                </div>
            ) : (
                <div className="mx-auto flex min-h-full w-full max-w-6xl flex-col items-center justify-center gap-5 px-5 py-6 md:flex-row md:gap-12 md:px-10">
                    <div className="grid aspect-square w-[min(44dvh,80vw)] shrink-0 place-items-center rounded-2xl bg-white p-2 md:w-[min(74dvh,42vw)]">
                        {qr ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={qr} alt={`QR code to join the show: ${link}`} className="h-full w-full" />
                        ) : <Loader2 className="h-10 w-10 animate-spin text-black" aria-label="Opening the room" />}
                    </div>
                    <div className="flex min-w-0 flex-col items-center gap-3 text-center md:items-start md:text-left">
                        <p className="font-mono text-xs tracking-[0.3em] text-[#ffb000]">{show.title?.toUpperCase()} · PHONES</p>
                        <h2 className="text-3xl font-black leading-tight sm:text-4xl lg:text-5xl">Scan to join the show.</h2>
                        {room && (
                            <div>
                                <p className="font-mono text-3xl tracking-[0.3em] sm:text-4xl">{room.code}</p>
                                <p className="mt-1 break-all text-xs text-slate-400">{link}</p>
                            </div>
                        )}
                        <p className="flex items-center gap-2 text-xl font-bold sm:text-2xl" role="status">
                            <Smartphone className="h-6 w-6 text-[#ffb000]" aria-hidden /> {phones} {phones === 1 ? 'phone' : 'phones'} joined
                        </p>
                        <p className="max-w-sm text-xs leading-relaxed text-slate-400">Phones can join until the song ends, even after you start. Their screens flash to the beat, and each phone shows a flashing warning before it joins.</p>
                        {localOnly && (
                            <p className="max-w-sm rounded-lg border border-amber-400/60 bg-amber-400/10 px-3 py-2 text-xs text-amber-200" role="note">
                                You opened the site on this computer (localhost), so a phone cannot open this code. Open the live site on the laptop, or use this computer&apos;s network address (for example http://192.168.1.20:3000) on the same wifi.
                            </p>
                        )}
                        {error && <p className="text-sm text-red-300" role="alert">{error}</p>}
                        <div className="mt-1 flex flex-wrap items-center justify-center gap-3 md:justify-start">
                            <button type="button" onClick={start} disabled={!room || starting}
                                className="flex min-h-12 items-center gap-2 rounded-xl bg-gradient-to-r from-[#ffb000] via-[#ff6a00] to-[#ff3d7a] px-6 text-base font-bold text-black hover:brightness-110 disabled:opacity-50">
                                {starting ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> : <Play className="h-5 w-5" aria-hidden />} Start the show
                            </button>
                            <button type="button" onClick={cancel} className="flex min-h-12 items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-5 text-sm font-bold hover:bg-white/20">
                                <X className="h-4 w-4" aria-hidden /> Cancel
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
