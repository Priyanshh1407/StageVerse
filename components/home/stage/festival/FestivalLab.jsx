'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { easing } from 'maath';
import * as THREE from 'three';
import { DEFAULT_LOOK } from '@/lib/show/look';
import { prepareSongShow, sampleSongShow } from '@/lib/show/timeline';
import { onlyGroup } from '@/lib/show/stages/club';
import { FIXED_VIEWS, stageCamera } from '@/lib/show/stages/camera';
import { STAGE_HOUSE_LIGHTS } from '@/lib/show/stages/houseLights';
import { withOwn } from '@/lib/show/stages/mainstageCues';
import { festivalColours } from '@/lib/show/stages/palettes';
import { limitStreamers } from '@/lib/show/stages/rig';
import { fitShot } from '@/lib/show/stages';
import { STAGES } from '@/lib/show/stages';
import { HITS, collectCues } from '@/lib/show/stages/cues';
import { useQualityTier, TIER_SETTINGS } from '../useQualityTier';
import EffectsToggle from '@/components/home/show/EffectsToggle';
import FestivalScene from './FestivalScene';
import { EXTRAS, extrasAllowed, fireExtra, readExtras, writeExtras } from '@/lib/show/stages/extras';
import { GENRES, GENRE_KEYS } from '@/lib/show/genres';

/**
 * Your own song on a test page: decoded in the browser at 22.05 kHz stereo and analysed in the homepage's worker
 * (../../show/analysisWorker.js), as the homepage does with an uploaded song. Nothing leaves the browser.
 */
async function analyseUpload(file, genre) {
    const ctx = new AudioContext();
    const decoded = await ctx.decodeAudioData(await file.arrayBuffer());
    ctx.close();
    const rate = 22050;
    const offline = new OfflineAudioContext(2, Math.ceil(decoded.duration * rate), rate);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start();
    const rendered = await offline.startRendering();
    const channels = [rendered.getChannelData(0).slice(), rendered.getChannelData(1).slice()];
    return new Promise((resolve, reject) => {
        const worker = new Worker(new URL('../../show/analysisWorker.js', import.meta.url), { type: 'module' });
        worker.onmessage = ({ data }) => { worker.terminate(); if (data.ok) resolve(data.show); else reject(new Error(data.error)); };
        worker.onerror = (e) => { worker.terminate(); reject(new Error(e.message || 'Analysis failed')); };
        worker.postMessage({ channels, sampleRate: rate, title: file.name.replace(/\.[^.]+$/, ''), genre }, channels.map((c) => c.buffer));
    });
}

// The test page for a built festival stage: the stage lit and running, with looks to switch between,
// the demo songs to play through it, camera shots, the light count and the FPS overlay. The homepage
// does not use any of this yet.


const PRESETS = {
    Calm: { sweep: 0.15, converge: 0, intensity: 0.55, speed: 0.25, haze: 0.8, crowd: 0.12, laser: 0, pixelChase: 0.3 },
    Groove: { sweep: 0.35, converge: 0, intensity: 0.85, speed: 0.9, haze: 0.6, crowd: 0.4, laser: 0.6, phaseSpread: 0.5 },
    Build: { sweep: 0.45, converge: 0, intensity: 0.95, speed: 1.6, haze: 0.5, crowd: 0.5, tiltWave: 0.25, laser: 0.8, strobeRandom: 0.3 },
    Peak: { sweep: 0.6, converge: 0, intensity: 1.3, speed: 2, haze: 0.4, crowd: 1, laser: 1, laserChase: 1, pixelSparkle: 0.5 },
    Drop: { sweep: 0.1, converge: 1, intensity: 1.4, speed: 2.2, haze: 0.3, crowd: 1, dropFx: 1, strobe: 1, laser: 1 },
    'House lights': STAGE_HOUSE_LIGHTS, // (shared with the homepage's grounds: lib/show/stages/houseLights.js)
};

/**
 * One frame: the song's look when one is playing; otherwise the chosen preset or cue (`source`) on a
 * 120 BPM beat, with any hit fired from the panel on top while it runs.
 */
function driveLook(look, source, song, clock, delta, stage, solo = null) {
    clock.t += delta;
    const s = song.current;
    if (s?.audio && !s.audio.paused) {
        const sample = sampleSongShow(s.show, s.audio.currentTime);
        // (a stage with cues of its own plays some of the show's cues as those: the mainstage)
        if (stage.cuePlan) s.plan ??= stage.cuePlan(s.show.sheet.cues);
        if (stage.shotPlan) s.shotPlan ??= stage.shotPlan(s.show.sheet.cues);
        const own = s.plan?.[sample.index];
        look.current = onlyGroup(withOwn(sample.look, own), source.current.only);
        look.shot = s.shotPlan?.[sample.index] ?? sample.shot;
        look.song = { t: s.audio.currentTime, duration: s.audio.duration || s.show.duration || 0 };
        return;
    }
    look.shot = null;
    look.song = null;
    const beat = clock.t * 2;
    const { look: p, shot, hit } = source.current;
    let next = { ...DEFAULT_LOOK, ...p, beatPos: p.house ? undefined : beat, pulse: p.house ? 0 : Math.exp(-(beat % 1) * 9) * (p.pulseAmount ?? 0.4) };
    if (hit) {
        const progress = (clock.t - hit.at) / HITS[hit.kind].dur;
        if (progress < 1) next = { ...next, ...HITS[hit.kind].apply(next, Math.max(0, progress)) };
        else source.current.hit = null;
    }
    if (source.current.visual) next = { ...next, screenVisual: source.current.visual };
    // (?ledMove=5: the pixel bars held on one move, to look at it: 5 the rectangle chaser, 6 the rectangle effects)
    if (source.current.ledMove != null) next = { ...next, ledMove: source.current.ledMove };
    look.current = onlyGroup(next, source.current.only);
    // a trial fixture on its own: the whole rig dark (the fixture reads the look at full itself)
    if (solo) look.current = { ...look.current, master: 0, blinder: 0, strobe: 0, dropFx: 0 };
    look.shot = shot ?? null;
}


function Driver({ look, source, song, clock, stage, solo }) {
    useFrame((_, delta) => {
        driveLook(look, source, song, clock.current, delta, stage, solo);
    });
    return null;
}

/** Count frames and write the rate into the overlay twice a second (r3f-perf crashed Turbopack's dev build). */
function countFrames(meter, state, delta) {
    state.frames++;
    state.time += delta;
    if (state.time < 0.5 || !meter.current) return;
    meter.current.textContent = `${Math.round(state.frames / state.time)} FPS`;
    state.frames = 0;
    state.time = 0;
}

function FpsMeter({ meter }) {
    const state = useRef({ frames: 0, time: 0 });
    useFrame((_, delta) => countFrames(meter, state.current, delta));
    return null;
}

/** The camera following the show: the cue's shot, the sky shot while fireworks are up (not for mines). */
function followShow(stage, look, camera, controls, aim, delta) {
    // (the stage's song camera: lib/show/stages/camera.js, shared with the homepage's festival grounds)
    const shot = stageCamera(stage, { look: look.current, shot: look.shot, t: look.song?.t ?? 0, duration: look.song?.duration ?? 0, aspect: camera.aspect, fov: camera.fov });
    aim.pos.set(...shot.pos);
    aim.look.set(...shot.target);
    const ease = shot.ease;
    easing.damp3(camera.position, aim.pos, ease, delta, shot.maxSpeed);
    if (controls.current) {
        easing.damp3(controls.current.target, aim.look, ease, delta, shot.maxSpeed);
        controls.current.update();
    }
}

function AutoCamera({ stage, look, controls }) {
    const aim = useRef({ pos: new THREE.Vector3(), look: new THREE.Vector3() });
    useFrame(({ camera }, delta) => followShow(stage, look, camera, controls, aim.current, Math.min(delta, 0.1)));
    return null;
}

function ViewRig({ shot, controls, frame = null }) {
    const camera = useThree((s) => s.camera);
    const size = useThree((s) => s.size);
    useEffect(() => {
        if (!shot) return;
        // (a stage with a frame: the view moved along its line of sight until the whole stage fills the window)
        const view = frame ? fitShot(shot, frame, size.width / Math.max(1, size.height), camera.fov) : shot;
        camera.position.set(...view.pos);
        controls.current?.target.set(...view.target);
        controls.current?.update();
    }, [shot, camera, controls, frame, size]);
    return null;
}

export default function FestivalLab({ stageKey }) {
    const stage = STAGES[stageKey];
    const tier = useQualityTier();
    const controls = useRef(null);
    const look = useRef(DEFAULT_LOOK);
    const song = useRef(null);
    const meter = useRef(null);
    const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const [preset, setPreset] = useState(PRESETS[params?.get('look')] ? params.get('look') : 'Build');
    // what the stage shows when no song plays: a preset or one of the shows' cues (and a hit on top)
    // (?visual=<name>: hold one of the mainstage's screen visuals, e.g. ?visual=tunnel)
    const source = useRef({ look: PRESETS[preset], shot: null, hit: null, only: params?.get('only'), visual: params?.get('visual'), ledMove: params?.get('ledMove') ? Number(params.get('ledMove')) : null });
    const clock = useRef({ t: 0 });
    const [cues, setCues] = useState(null);
    const [cueKindOn, setCueKindOn] = useState(null);
    const choosePreset = (name) => { setPreset(name); setCueKindOn(null); source.current = { ...source.current, look: PRESETS[name], shot: null, hit: null }; };
    // (a stage's own take on a cue, e.g. the mainstage's focus without the floor beams)
    const chooseCue = (cue) => { setCueKindOn(cue.kind); source.current = { ...source.current, look: { ...cue.look, ...(stage.cuePatch?.(cue.kind) ?? {}) }, shot: cue.shot, hit: null }; };
    const fireHit = (kind) => { source.current = { ...source.current, hit: { kind, at: clock.current.t } }; };
    // the cues of every demo song, loaded the first time the list is opened
    const loadCues = async () => {
        if (cues) return;
        const shows = await Promise.all(demos.map((d) => fetch(d.show).then((r) => r.json()).catch(() => null)));
        const all = collectCues(shows.filter(Boolean));
        setCues([...all, ...(stage.extraCues?.(all) ?? [])]);
    };
    const [shotName, setShotName] = useState(stage.shots[params?.get('view')] ? params.get('view') : 'wide');
    // ?cam=x,y,z&target=x,y,z: a camera of your own (a camera button returns to the stage's shots)
    const [custom, setCustom] = useState(() => {
        const read = (key) => params?.get(key)?.split(',').map(Number);
        const cam = read('cam');
        const target = read('target');
        return cam?.length === 3 && cam.every(Number.isFinite) ? { pos: cam, target: target?.length === 3 && target.every(Number.isFinite) ? target : stage.shots.wide.target } : null;
    });
    // (every moving head in the layout, always: no light-count choice, so nothing is ever left out)
    const [perf, setPerf] = useState(params?.get('perf') !== '0');
    const [solo, setSolo] = useState(null);   // a trial fixture shown on its own
    const [panel, setPanel] = useState(params?.get('panel') !== '0');
    const [follow, setFollow] = useState(params?.get('follow') === '1');
    const [demos, setDemos] = useState([]);
    const [playing, setPlaying] = useState(null);
    // the performer: a band on the desert stage, a DJ elsewhere (the Performer component reads the genre)
    const control = useRef({ mode: 'song', song: { genre: stage.performer === 'band' ? 'pop' : 'edm' } });

    // your own song: its genre (the stage's home genre to begin with), the analysis status, and the song once analysed
    const [uploadGenre, setUploadGenre] = useState(stage.homeGenres?.[0] ?? 'edm');
    const [upload, setUpload] = useState({ status: null, error: null, song: null });
    const uploadInput = useRef(null);
    const onUpload = async (file) => {
        if (!file) return;
        stop();
        if (upload.song?.url) URL.revokeObjectURL(upload.song.url);
        setUpload({ status: `Analysing ${file.name}...`, error: null, song: null });
        try {
            const show = await analyseUpload(file, uploadGenre);
            const url = URL.createObjectURL(file);
            const mine = { slug: 'your-song', title: file.name.replace(/\.[^.]+$/, ''), show: { ...show, audio: url }, url };
            setUpload({ status: `${mine.title}: ${Math.round(show.bpm)} BPM, ${show.sections?.length ?? 0} sections`, error: null, song: mine });
            play(mine);
        } catch (e) {
            setUpload({ status: null, error: `Could not analyse it: ${e.message}`, song: null });
        }
    };

    const play = async (demo, startAt = 0) => {
        song.current?.audio?.pause();
        // (a demo's show is fetched; your own song's comes with it, already analysed)
        const prepared = prepareSongShow(typeof demo.show === 'string' ? await (await fetch(demo.show)).json() : demo.show);
        // (the festival stages' extra colours: every second change of colour from FESTIVAL_PALETTES)
        // (and a stage may fire streamers less often: the mainstage twice a song)
        const show = { ...prepared, sheet: festivalColours(prepared.sheet, Math.round(prepared.duration ?? 0)), hits: limitStreamers(prepared.hits, stage.maxStreamers) };
        const audio = new Audio(encodeURI(show.audio));
        if (startAt > 0) audio.addEventListener('loadedmetadata', () => { audio.currentTime = Math.min(startAt, audio.duration - 1); }, { once: true });
        // the last note: the house lights come up (the washes only, warm yellow), as at the end of a concert
        audio.addEventListener('ended', () => { setPlaying(null); setPreset('House lights'); setCueKindOn(null); source.current = { ...source.current, look: PRESETS['House lights'], shot: null, hit: null }; });
        song.current = { show, audio };
        await audio.play().catch(() => {});
        setPlaying(demo.slug);
    };
    const stop = () => { song.current?.audio?.pause(); song.current = null; setPlaying(null); };

    useEffect(() => {
        // ?song=<slug>&t=<seconds> starts a song straight away (for checking a moment, e.g. a finale)
        const asked = params?.get('song');
        fetch('/shows/index.json').then((r) => r.json()).then((index) => {
            setDemos(index.demos ?? []);
            const demo = index.demos?.find((d) => d.slug === asked);
            if (demo) play(demo, Number(params.get('t')) || 0);
            // ?cue=<name> holds one of the shows' cues (e.g. ?cue=Circle · all beams)
            const askedCue = params?.get('cue');
            if (askedCue && !demo) {
                Promise.all((index.demos ?? []).map((d) => fetch(d.show).then((r) => r.json()).catch(() => null))).then((shows) => {
                    const shared = collectCues(shows.filter(Boolean));
                    const all = [...shared, ...(stage.extraCues?.(shared) ?? [])];
                    setCues(all);
                    const cue = all.find((c) => c.kind.toLowerCase() === askedCue.toLowerCase());
                    if (cue) chooseCue(cue);
                });
            }
        }).catch(() => {});
        return () => song.current?.audio?.pause();
    }, []);

    if (tier === null) return <div className="grid h-screen place-items-center bg-[#02030a] font-mono text-amber-300">Loading stage…</div>;
    const settings = TIER_SETTINGS[tier === 0 ? 1 : tier];
    const lights = Infinity;
    const button = (on) => `rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors ${on ? 'bg-[#ff6a00] text-black' : 'bg-white/10 text-white hover:bg-white/20'}`;
    const shot = custom ?? stage.shots[shotName];

    return (
        <div className="relative h-screen w-full bg-[#010208]">
            <Canvas camera={{ position: shot.pos, fov: 55, near: 0.5, far: 1200 }} dpr={settings.dpr} gl={{ antialias: !settings.bloom, powerPreference: 'high-performance' }}
                onCreated={({ gl }) => { gl.debug.checkShaderErrors = true; }}>
                <Driver look={look} source={source} song={song} clock={clock} stage={stage} solo={solo} />
                <FestivalScene stage={stage} look={look} count={lights} bloom={settings.bloom} quality={tier >= 2 ? 'high' : 'low'} control={control} extrasSolo={solo} />
                <OrbitControls ref={controls} makeDefault target={shot.target} />
                <ViewRig shot={shot} controls={controls} frame={custom || FIXED_VIEWS.has(shotName) ? null : stage.frame ?? null} />
                {follow && <AutoCamera stage={stage} look={look} controls={controls} />}
                {perf && <FpsMeter meter={meter} />}
            </Canvas>

            {perf && <div ref={meter} className="absolute bottom-3 right-3 rounded-md bg-black/70 px-2.5 py-1 font-mono text-sm text-amber-300">… FPS</div>}
            <div className="absolute left-3 top-3 max-h-[calc(100vh-1.5rem)] w-[18rem] overflow-y-auto rounded-xl border border-white/10 bg-black/75 p-3 text-white backdrop-blur">
                <div className="flex items-start justify-between gap-2">
                    <h1 className="text-sm font-bold">{stage.title} <span className="font-normal text-white/60">· built</span></h1>
                    <div className="flex shrink-0 gap-1.5">
                        <EffectsToggle />
                        <button type="button" className={button(false)} onClick={() => setPanel((o) => !o)}>{panel ? 'Hide' : 'Show'}</button>
                    </div>
                </div>
                {panel && (
                    <>
                        <p className="mt-1 text-[11px] text-white/55">Test page only: the homepage does not use this stage yet.</p>
                        <p className="mt-3 text-[11px] uppercase tracking-wider text-white/50">Look</p>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                            {Object.keys(PRESETS).map((name) => <button key={name} type="button" className={button(!playing && !cueKindOn && preset === name)} onClick={() => { stop(); choosePreset(name); }}>{name}</button>)}
                        </div>
                        <p className="mt-3 text-[11px] uppercase tracking-wider text-white/50">Hits (on top of the look)</p>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                            {Object.keys(HITS).map((kind) => <button key={kind} type="button" className={button(false)} onClick={() => fireHit(kind)}>{kind}</button>)}
                        </div>
                        <details className="mt-3" onToggle={(e) => e.currentTarget.open && loadCues()}>
                            <summary className="cursor-pointer text-[11px] uppercase tracking-wider text-white/50">Every cue in the shows{cues ? ` (${cues.length})` : ''}</summary>
                            {!cues && <p className="mt-1 text-[11px] text-white/50">Loading the cues of the demo songs…</p>}
                            <div className="mt-1 flex flex-wrap gap-1.5">
                                {cues?.map((cue) => (
                                    <button key={cue.kind} type="button" title={`from ${cue.song}, ${Math.floor(cue.t / 60)}:${String(Math.floor(cue.t % 60)).padStart(2, '0')}`}
                                        className={button(!playing && cueKindOn === cue.kind)} onClick={() => { stop(); chooseCue(cue); }}>{cue.kind}</button>
                                ))}
                            </div>
                        </details>
                        <p className="mt-3 text-[11px] uppercase tracking-wider text-white/50">Play a song through it</p>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                            {demos.map((d) => <button key={d.slug} type="button" className={button(playing === d.slug)} onClick={() => (playing === d.slug ? stop() : play(d))}>{d.title}</button>)}
                            {upload.song && <button type="button" className={button(playing === 'your-song')} onClick={() => (playing === 'your-song' ? stop() : play(upload.song))}>{upload.song.title}</button>}
                        </div>
                        <p className="mt-3 text-[11px] uppercase tracking-wider text-white/50">Your own song (analysed in this browser)</p>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            {GENRE_KEYS.map((g) => <button key={g} type="button" className={button(uploadGenre === g)} onClick={() => setUploadGenre(g)}>{GENRES[g].label}</button>)}
                            <button type="button" className={button(false)} onClick={() => uploadInput.current?.click()}>Choose a song...</button>
                            <input ref={uploadInput} type="file" accept="audio/*" className="hidden" onChange={(e) => { onUpload(e.target.files?.[0]); e.target.value = ''; }} />
                        </div>
                        {upload.status && <p className="mt-1 text-[11px] text-white/60">{upload.status}</p>}
                        {upload.error && <p className="mt-1 text-[11px] text-red-300">{upload.error}</p>}
                        <p className="mt-3 text-[11px] uppercase tracking-wider text-white/50">Camera</p>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                            {Object.keys(stage.shots).map((name) => <button key={name} type="button" className={button(shotName === name)} onClick={() => { setCustom(null); setShotName(name); }}>{name}</button>)}
                        </div>
                        <div className="mt-3 flex flex-wrap gap-1.5">
                            <button type="button" className={button(follow)} onClick={() => setFollow((f) => !f)}>Camera follows the show</button>
                            <button type="button" className={button(perf)} onClick={() => setPerf((p) => !p)}>FPS</button>
                            <Link href={`/lab/${stageKey}?layout=1`} className={button(false)}>Layout view</Link>
                        </div>
                        <TrialFixtures stageKey={stageKey} button={button} solo={solo} setSolo={setSolo} />
                        <p className="mt-3 text-[11px] text-white/50">Tier {tier}: {settings.bloom ? 'bloom on' : 'bloom off'}. Drag to orbit, scroll to zoom.</p>
                    </>
                )}
            </div>
        </div>
    );
}

/** The trial fixtures on this stage (lib/show/stages/extras.js): a switch each (saved in this browser, also used on the
 *  homepage) and a button to fire the ones that only run at moments (drops, the finale). */
function TrialFixtures({ stageKey, button, solo, setSolo }) {
    const [on, setOn] = useState(readExtras);
    const here = EXTRAS.filter((e) => e.stages.includes(stageKey));
    if (!extrasAllowed() || here.length === 0) return null;
    const save = (next) => { setOn(next); writeExtras(next); };
    const toggle = (key) => save({ ...on, [key]: !on[key] });
    // the fin feet: one option at a time (or none)
    const finFeet = here.filter((e) => e.group === 'finFeet');
    const pickFinFeet = (key) => {
        save({ ...on, ...Object.fromEntries(finFeet.map((e) => [e.key, e.key === key])) });
        if (solo && finFeet.some((e) => e.key === solo)) setSolo(key);
    };
    const others = here.filter((e) => !e.group);
    const label = (key) => here.find((e) => e.key === key)?.label;
    const heading = 'mt-3 text-[11px] uppercase tracking-wider text-white/50';
    return (
        <>
            <p className={heading}>Trial fixtures: on its own (the rest of the rig dark)</p>
            <div className="mt-1 flex flex-wrap gap-1.5">
                <button type="button" aria-pressed={!solo} className={button(!solo)} onClick={() => setSolo(null)}>Whole rig</button>
                {here.map((e) => <button key={e.key} type="button" aria-pressed={solo === e.key} className={button(solo === e.key)} onClick={() => setSolo(solo === e.key ? null : e.key)}>{e.label}</button>)}
            </div>
            {solo && <p className="mt-1 text-[11px] text-amber-300/90">Showing only: {label(solo)}, at full. Press Whole rig to bring everything back.</p>}
            {finFeet.length > 0 && (
                <>
                    <p className={heading}>Fin feet (pick one)</p>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                        <button type="button" aria-pressed={finFeet.every((e) => !on[e.key])} className={button(finFeet.every((e) => !on[e.key]))} onClick={() => pickFinFeet(null)}>Off</button>
                        {finFeet.map((e) => <button key={e.key} type="button" aria-pressed={!!on[e.key]} className={button(!!on[e.key])} onClick={() => pickFinFeet(e.key)}>{e.label}</button>)}
                    </div>
                </>
            )}
            {others.length > 0 && (
                <>
                    <p className={heading}>Other trial fixtures (on / off)</p>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                        {others.map((e) => <button key={e.key} type="button" aria-pressed={!!on[e.key]} className={button(!!on[e.key])} onClick={() => toggle(e.key)}>{e.label}: {on[e.key] ? 'on' : 'off'}</button>)}
                    </div>
                </>
            )}
            {!solo && here.some((e) => e.fire && on[e.key]) && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {here.filter((e) => e.fire && on[e.key]).map((e) => <button key={e.key} type="button" className={button(false)} onClick={() => fireExtra(e.key)}>Fire: {e.label.split(' (')[0]}</button>)}
                </div>
            )}
        </>
    );
}
