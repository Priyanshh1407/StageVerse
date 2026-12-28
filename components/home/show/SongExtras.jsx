'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { addAfterEffect } from '@react-three/fiber';
import { Check, Download, Heart, Info, Link2, Send, Smartphone, X } from 'lucide-react';
import { songLink } from '@/lib/show/share';

// Extras for a playing song, each behind its own switch (lib/features.js):
//   share        a link that opens this song at this moment, a poster of the stage as it looks now, and a preview
//                of it as an Instagram story (a 9:16 crop of the live stage, with a picture to save)
//   how it works what the analysis found and why the rig is doing what it does, live

const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** The stage canvas as it looks right now, with the song's name on it, saved as a JPEG. */
function savePoster(stage, show) {
    const source = stage?.querySelector('canvas');
    if (!source) return;
    // a WebGL canvas can only be read in the frame it was drawn: wait for the next one
    const stop = addAfterEffect(() => {
        stop();
        const poster = document.createElement('canvas');
        poster.width = source.width;
        poster.height = source.height;
        const ctx = poster.getContext('2d');
        ctx.drawImage(source, 0, 0);
        const w = poster.width;
        const h = poster.height;
        const unit = w / 100;
        const shade = ctx.createLinearGradient(0, h * 0.62, 0, h);
        shade.addColorStop(0, 'rgba(0,0,0,0)');
        shade.addColorStop(1, 'rgba(0,0,0,0.85)');
        ctx.fillStyle = shade;
        ctx.fillRect(0, h * 0.62, w, h * 0.38);
        ctx.fillStyle = '#ffffff';
        ctx.font = `800 ${unit * 4.2}px system-ui, sans-serif`;
        ctx.fillText(show.title, unit * 4, h - unit * 7.5, w - unit * 8);
        ctx.fillStyle = '#ffb000';
        ctx.font = `600 ${unit * 1.7}px system-ui, sans-serif`;
        ctx.fillText(`${show.artist ? `${show.artist} · ` : ''}lit by StageVerse · stage-verse.vercel.app`, unit * 4, h - unit * 4, w - unit * 8);
        poster.toBlob((blob) => {
            if (!blob) return;
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `stageverse-${(show.slug ?? show.title).toLowerCase().replace(/[^a-z0-9]+/g, '-')}.jpg`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        }, 'image/jpeg', 0.92);
    });
}

/**
 * Draws the stage into a 9:16 story frame: the middle of the picture, filling the frame (how a story crops a wider
 * picture), with the song on a sticker near the bottom. The preview and the saved picture both come from here.
 */
function drawStory(ctx, source, w, h, show) {
    const want = w / h;
    const have = source.width / source.height;
    const sw = have > want ? source.height * want : source.width;
    const sh = have > want ? source.height : source.width / want;
    ctx.drawImage(source, (source.width - sw) / 2, (source.height - sh) / 2, sw, sh, 0, 0, w, h);
    const unit = w / 100;
    const shade = ctx.createLinearGradient(0, h * 0.6, 0, h);
    shade.addColorStop(0, 'rgba(0,0,0,0)');
    shade.addColorStop(1, 'rgba(0,0,0,0.55)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, h * 0.6, w, h * 0.4);
    // the music sticker: a rounded white pill with the song
    const label = `\u266A ${show.title}${show.artist ? ` \u00B7 ${show.artist}` : ''}`;
    ctx.font = `700 ${unit * 4.4}px system-ui, sans-serif`;
    const textW = Math.min(w - unit * 16, ctx.measureText(label).width);
    const padX = unit * 4;
    const boxW = textW + padX * 2;
    const boxH = unit * 10;
    const x = (w - boxW) / 2;
    const y = h * 0.72;
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.beginPath();
    ctx.roundRect(x, y, boxW, boxH, boxH / 2);
    ctx.fill();
    ctx.fillStyle = '#111111';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + padX, y + boxH / 2, textW);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = `600 ${unit * 3}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('lit by StageVerse', w / 2, y + boxH + unit * 6);
    ctx.textAlign = 'start';
    ctx.textBaseline = 'alphabetic';
}

/** Save the story picture (1080 x 1920) from the stage as it looks now. */
function saveStory(stage, show) {
    const source = stage?.querySelector('canvas');
    if (!source) return;
    const stop = addAfterEffect(() => {
        stop();
        const out = document.createElement('canvas');
        out.width = 1080;
        out.height = 1920;
        drawStory(out.getContext('2d'), source, out.width, out.height, show);
        out.toBlob((blob) => {
            if (!blob) return;
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `stageverse-story-${(show.slug ?? show.title).toLowerCase().replace(/[^a-z0-9]+/g, '-')}.jpg`;
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        }, 'image/jpeg', 0.92);
    });
}

/** How the stage would look as an Instagram story: a live 9:16 phone, with the story's own top and bottom bars. Nothing is posted. */
function StoryPreview({ show, stage, onClose }) {
    const canvas = useRef(null);
    const close = useRef(null);
    useEffect(() => {
        const source = stage.current?.querySelector('canvas');
        const ctx = canvas.current?.getContext('2d');
        if (!source || !ctx) return undefined;
        // a WebGL canvas can only be read in the frame it was drawn: copy it after every frame
        const stop = addAfterEffect(() => drawStory(ctx, source, 360, 640, show));
        return stop;
    }, [stage, show]);
    useEffect(() => {
        close.current?.focus();
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [onClose]);
    // (drawn into the stage itself: the controls bar it is opened from has its own stacking, and in full screen only
    // what is inside the stage shows)
    const host = stage.current;
    if (!host) return null;
    return createPortal(
        <div role="dialog" aria-modal="true" aria-label="Instagram story preview" className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-3 overflow-y-auto bg-black/92 p-4">
            <div className="relative aspect-[9/16] h-[min(70dvh,640px)] overflow-hidden rounded-[28px] border-4 border-white/20 bg-black shadow-2xl">
                <canvas ref={canvas} width={360} height={640} className="h-full w-full" />
                <div className="pointer-events-none absolute inset-x-0 top-0 bg-gradient-to-b from-black/60 to-transparent px-3 pb-8 pt-3 text-white">
                    <div className="h-0.5 overflow-hidden rounded-full bg-white/35"><div className="story-progress h-full bg-white" /></div>
                    <div className="mt-2 flex items-center gap-2 text-xs font-semibold">
                        <span className="grid h-7 w-7 place-items-center rounded-full bg-gradient-to-tr from-[#ffb000] via-[#ff3d7a] to-[#8a2be2] text-[10px] font-black text-white">you</span>
                        <span>your.name</span><span className="font-normal text-white/70">now</span>
                    </div>
                </div>
                <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center gap-3 px-3 pb-4 text-white">
                    <span className="flex-1 rounded-full border border-white/60 px-4 py-2 text-xs text-white/85">Send message</span>
                    <Heart className="h-6 w-6" aria-hidden /><Send className="h-6 w-6" aria-hidden />
                </div>
            </div>
            <p className="max-w-xs text-center text-xs text-white/70">A preview of the middle of the live stage as a story. Nothing is posted to Instagram: save the picture, then add it from your phone.</p>
            <div className="flex gap-2">
                <button type="button" onClick={() => saveStory(stage.current, show)} className="flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-xs font-bold text-black"><Download className="h-4 w-4" aria-hidden /> Save story picture</button>
                <button ref={close} type="button" onClick={onClose} className="flex items-center gap-1.5 rounded-lg border border-white/30 bg-white/10 px-3 py-2 text-xs font-bold text-white"><X className="h-4 w-4" aria-hidden /> Close</button>
            </div>
        </div>,
        host,
    );
}

/** Share buttons for the now-playing panel. */
export function ShareButtons({ show, time, stage }) {
    const [copied, setCopied] = useState(false);
    const [story, setStory] = useState(false);
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(songLink(show.slug, time, window.location.origin));
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
        } catch { /* clipboard blocked: nothing to do */ }
    };
    const button = 'flex shrink-0 items-center gap-1 rounded-lg border border-white/15 bg-white/10 px-2 py-1 text-xs font-bold hover:bg-white/20';
    return (
        <>
            {show.slug && (
                <button type="button" onClick={copy} className={button} title="Copy a link that opens this song at this moment">
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Link2 className="h-3.5 w-3.5" />} {copied ? 'Copied' : 'Link'}
                </button>
            )}
            <button type="button" onClick={() => savePoster(stage.current, show)} className={button} title="Save a picture of the stage as it looks now">
                <Download className="h-3.5 w-3.5" /> Poster
            </button>
            <button type="button" onClick={() => setStory(true)} className={button} title="See how the stage would look as an Instagram story">
                <Smartphone className="h-3.5 w-3.5" /> Story
            </button>
            {story && <StoryPreview show={show} stage={stage} onClose={() => setStory(false)} />}
        </>
    );
}

const SECTION_WHY = {
    intro: 'A quiet opening: few lights, slow movement, so there is somewhere to build to.',
    verse: 'A verse: steady and held back, the lights leave room for the voice.',
    groove: 'A groove: the beat is in, the rig moves on it but keeps something back.',
    build: 'A build: the energy is rising, so the movement tightens and speeds up towards the drop.',
    peak: 'A peak: the loudest part, so every group is on, at full speed, with strobes on the phrases.',
    breakdown: 'A breakdown: the drums drop out, so the rig goes soft and wide.',
    outro: 'The ending: the rig winds down with the music.',
};
const HIT_WHY = {
    drop: 'The drop: the first beat of a peak',
    burst: 'A burst: the loudness jumped suddenly here',
    strobe: 'Strobes: the start of a phrase in a loud part',
    blinder: 'Blinders: the start of a phrase',
    co2: 'CO2: with the drop, or as an accent on the beat',
    co2Truss: 'CO2 from the truss: with the floor jets on a big moment',
    confetti: 'Confetti: a drop, or the finale',
    streamers: 'Streamers: one burst on a big drop or in the finale',
    firework: 'Fireworks: stage pyro on drops, shells only in the finale',
};

/** What the analysis found, and what the rig is doing about it right now. */
export function HowItWorks({ show, control, onClose }) {
    const [t, setT] = useState(0);
    useEffect(() => {
        let frame;
        let last = 0;
        const tick = (now) => {
            // about 20 times a second is enough for the beat dots
            if (now - last > 50) { last = now; setT(control.current.audio?.currentTime ?? 0); }
            frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [control]);

    const beats = show.beats ?? [];
    let beat = 0;
    while (beat + 1 < beats.length && beats[beat + 1] <= t) beat++;
    const meter = show.meter ?? 4;
    const section = show.sections.find((s) => t >= s.start && t < s.end);
    const cue = [...(show.cues ?? [])].reverse().find((c) => c.t <= t);
    const energy = show.energy?.[Math.min(show.energy.length - 1, Math.floor(t * 2))] ?? 0;
    const recent = (show.hits ?? []).filter((h) => HIT_WHY[h.kind] && h.t <= t && h.t > t - 6).slice(-4).reverse();
    const next = (show.hits ?? []).find((h) => h.t > t && ['drop', 'co2', 'confetti', 'streamers', 'firework'].includes(h.kind));

    return (
        <aside className="absolute left-4 top-20 z-30 w-[19rem] rounded-lg border border-white/10 bg-black/90 p-4 text-white" aria-label="How the light show works">
            <div className="mb-2 flex items-center justify-between">
                <h2 className="flex items-center gap-1.5 font-mono text-xs tracking-[0.25em] text-amber-300"><Info className="h-3.5 w-3.5" /> HOW IT WORKS</h2>
                <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 hover:bg-white/10"><X className="h-4 w-4" /></button>
            </div>
            <p className="text-xs leading-snug text-slate-300">Before the song played, StageVerse found its tempo, every beat and its sections. The show is programmed from those; nothing is random.</p>

            <div className="mt-3 flex items-center justify-between text-xs">
                <span className="font-mono text-slate-400">{show.bpm} BPM · bar {Math.floor(beat / meter) + 1}</span>
                <span className="flex gap-1.5" aria-hidden>
                    {Array.from({ length: meter }, (_, i) => (
                        <span key={i} className={`h-2.5 w-2.5 rounded-full ${beat % meter === i ? (i === 0 ? 'bg-amber-300' : 'bg-white') : 'bg-white/20'}`} />
                    ))}
                </span>
            </div>
            <div className="mt-2">
                <div className="flex justify-between text-xs text-slate-400"><span>Loudness</span><span>{Math.round(energy * 100)}%</span></div>
                <div className="mt-0.5 h-1.5 overflow-hidden rounded bg-white/10"><div className="h-full bg-gradient-to-r from-[#ffb000] via-[#ff6a00] to-[#ff3d7a]" style={{ width: `${Math.round(energy * 100)}%` }} /></div>
            </div>

            {section && (
                <div className="mt-3">
                    <div className="text-xs font-bold">{section.label ?? section.kind} <span className="font-mono font-normal text-slate-400">{fmt(section.start)}–{fmt(section.end)}</span></div>
                    <p className="text-xs leading-snug text-slate-300">{SECTION_WHY[section.kind] ?? ''}</p>
                </div>
            )}
            {cue?.name && <p className="mt-2 text-xs text-slate-300"><span className="text-slate-400">Cue now:</span> <b className="text-white">{cue.name}</b> (since {fmt(cue.t)})</p>}

            <div className="mt-3 min-h-[4.5rem] border-t border-white/10 pt-2">
                <div className="text-xs text-slate-400">Just fired</div>
                {recent.length === 0 && <p className="text-xs text-slate-400">Nothing in the last few seconds.</p>}
                <ul className="space-y-0.5">
                    {recent.map((h, i) => <li key={`${h.t}-${h.kind}-${i}`} className="text-xs text-slate-200"><span className="font-mono text-slate-400">{fmt(h.t)}</span> {HIT_WHY[h.kind] ?? h.kind}</li>)}
                </ul>
            </div>
            {next && <p className="mt-2 text-xs text-slate-400">Next effect in <b className="text-white">{Math.max(0, next.t - t).toFixed(1)} s</b>: {(HIT_WHY[next.kind] ?? next.kind).split(':')[0].toLowerCase()}</p>}
        </aside>
    );
}
