import { DEFAULT_LOOK, mixLooks, mixHex, smoothstep } from './look.js';
import { inScreenStrobe } from './screenStrobe';
import { CO2_FADE, CO2_TRUSS_JETS, co2At } from './co2.js';
import { CONFETTI_LIFE, CONFETTI_UNITS, STREAMER_LIFE, STREAMER_UNITS } from './confetti.js';
import { hitsState } from './effects.js';
import { cryoAt, planCryo } from './cryo.js';

// One engine plays both shows:
//  - the scroll show, where `t` is scroll progress 0..1, and
//  - the song show, where `t` is seconds into the song.
// A cue sheet is a list of { t, fade, name?, look?: partial look, shot? }. Each cue changes only
// what it names; everything else carries over from the cues before it (like a lighting console's
// tracking mode). A cue fades from whatever was showing when it fired to its look over `fade`.

/** Precompute every cue's full look, starting look and shot, so sampling is cheap. */
export function resolveCueSheet(cues, base = DEFAULT_LOOK) {
    const sorted = [...cues].sort((a, b) => a.t - b.t);
    const resolved = [];
    let full = { ...DEFAULT_LOOK, ...base };
    let shown = full;           // what was on stage when the next cue fires
    let shot = 'wide';
    sorted.forEach((cue, i) => {
        if (i > 0) {
            const prev = resolved[i - 1];
            const k = prev.fade > 0 ? smoothstep((cue.t - prev.t) / prev.fade) : 1;
            shown = mixLooks(prev.from, prev.look, k);
        }
        full = { ...full, ...(cue.look || {}) };
        shot = cue.shot || shot;
        resolved.push({ t: cue.t, fade: cue.fade ?? 0, name: cue.name, look: full, from: shown, shot });
    });
    return { cues: resolved, base: { ...DEFAULT_LOOK, ...base } };
}

/** Index of the last cue at or before t (binary search), or -1. */
export function cueIndexAt(list, t, key = 't') {
    let lo = 0;
    let hi = list.length - 1;
    let found = -1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const v = key ? list[mid][key] : list[mid];
        if (v <= t) {
            found = mid;
            lo = mid + 1;
        } else hi = mid - 1;
    }
    return found;
}

/** The look and camera shot at time t. */
export function sampleCueSheet(sheet, t) {
    const i = cueIndexAt(sheet.cues, t);
    if (i < 0) return { look: sheet.base, shot: sheet.cues[0]?.shot || 'wide', index: -1, name: null };
    const cue = sheet.cues[i];
    const k = cue.fade > 0 ? smoothstep((t - cue.t) / cue.fade) : 1;
    return { look: mixLooks(cue.from, cue.look, k), shot: cue.shot, index: i, name: cue.name };
}

/**
 * Song show: the cue sheet plus effects locked to the music.
 * `show` = { cues, beats: [s], downbeats: [beat index], hits: [{ t, kind, dur }] }.
 */
// A focus in two colours: the two colours' beams meet side by side, this far (metres, on the live stage) either side
// of the centre, so both colours show; on one point they added up to white. Every song, demo or uploaded, on every
// stage (the mainstage and the desert stage set their own distance: lib/show/stages/mainstageCues.js)
export const FOCUS_SPLIT = 1.6;
const withSplit = (cues = []) => cues.map((cue) => {
    if (/two colours/i.test(cue.name ?? '')) return { ...cue, look: { ...cue.look, focusSplit: FOCUS_SPLIT } };
    // (every other cue that aims the beams together meets on one point)
    return cue.look && 'converge' in cue.look ? { ...cue, look: { ...cue.look, focusSplit: 0 } } : cue;
});

/**
 * How slow a song feels, 0..1 (1 = the crowd sways from side to side instead of jumping): from the middle beat
 * gap, so it needs no tempo field and works for uploaded songs. 96 BPM and under is fully slow, 112 and over not.
 */
export function slownessOf(beats) {
    if (!beats || beats.length < 8) return 0;
    const gaps = [];
    for (let i = 1; i < beats.length; i++) gaps.push(beats[i] - beats[i - 1]);
    gaps.sort((x, y) => x - y);
    const bpm = 60 / gaps[Math.floor(gaps.length / 2)];
    return Math.min(1, Math.max(0, (112 - bpm) / 16));
}

export function prepareSongShow(show) {
    return {
        ...show,
        slow: slownessOf(show.beats),
        sheet: resolveCueSheet(withSplit(show.cues)),
        downbeatSet: new Set(show.downbeats || []),
        hits: [...(show.hits || [])].sort((a, b) => a.t - b.t),
        // when the cryo jets fire (stages with cryo jets): lib/show/cryo.js
        cryo: planCryo(show),
    };
}

// The crowd's energy by section (1 = everyone jumping)
export const CROWD_ENERGY = { peak: 1, build: 0.5, groove: 0.4, verse: 0.25, breakdown: 0.15, intro: 0.12, outro: 0.12 };

export function sampleSongShow(show, t) {
    const sample = sampleCueSheet(show.sheet, t);
    const look = { ...sample.look };
    // (the screens pick their visuals by the song's genre, and the desert's wall shows its title)
    look.songGenre = show.genre;
    look.slow = show.slow ?? 0;
    look.songTitle = show.title;
    look.songArtist = show.artist;

    // Beat pulse: a sharp hit on every beat that decays quickly; downbeats hit harder
    const b = cueIndexAt(show.beats, t, null);
    if (b >= 0) {
        const since = t - show.beats[b];
        const strength = show.downbeatSet.has(b) ? 1 : 0.6;
        look.pulse = Math.exp(-since * 9) * strength * look.pulseAmount;
        // Beat position (beats since the start, with fraction) for beat-locked effects
        const len = (show.beats[b + 1] ?? show.beats[b] + 0.5) - show.beats[b];
        look.beatPos = b + Math.min(1, since / len);
    }

    // How hard the crowd moves: it only jumps in the peaks, bounces in a groove or a build, sways otherwise
    const section = show.sections?.find((s) => t >= s.start && t < s.end);
    look.crowd = CROWD_ENERGY[section?.kind] ?? 0.15;
    // (the part of the song: the warehouse's kinetic ceiling takes its shape from it)
    if (section) look.sectionKind = section.kind;
    // the cryo jets' cue (a song always has one; the jets read `cryo` only while it's set)
    look.cryoCue = true;
    const cryo = cryoAt(show.cryo, t);
    look.cryo = cryo?.level ?? 0;
    look.cryoSide = cryo?.side ?? 0;
    look.cryoReveal = cryo?.reveal ?? 2;

    // Brightness follows the song's loudness, as much as the cue asks
    if (look.energyFollow > 0 && show.energy?.length) {
        const x = Math.min(show.energy.length - 1, Math.max(0, t * 2));
        const i = Math.floor(x);
        const e = show.energy[i] + ((show.energy[i + 1] ?? show.energy[i]) - show.energy[i]) * (x - i);
        // (never below ~40% of the cue: quiet passages dimmed the rig, the aerial beams most, too far)
        look.intensity *= 1 - look.energyFollow + look.energyFollow * (0.4 + 0.8 * e);
    }

    // Every hit still running applies (several can land on the same beat: a burst, a strobe, a blinder)
    // (all of them: a held tint can run for minutes; a song has only a few dozen hits)
    for (let h = cueIndexAt(show.hits, t); h >= 0; h--) {
        const hit = show.hits[h];
        const p = (t - hit.t) / hit.dur;
        if (p >= 1) continue;
        if (hit.kind === 'drop') {
            // A real drop: a white blast, hard strobing, beams slammed onto the stage centre,
            // floor fixtures thrown out and the lasers chasing, then release
            look.strobe = Math.max(look.strobe, p < 0.7 ? 1 : (1 - p) / 0.3);
            look.blinder = Math.max(look.blinder, Math.max(0, 1 - p * 4));
            look.dropFx = Math.max(look.dropFx ?? 0, 1 - p);
            look.laserChase = 1;
            look.laser = Math.max(look.laser, 1);
        } else if (hit.kind === 'blinder') {
            look.blinder = Math.max(look.blinder, 1 - p);
        } else if (hit.kind === 'strobe') {
            look.strobe = Math.max(look.strobe, 1);
            if (hit.color) look.strobeColor = hit.color;
        } else if (hit.kind === 'tint') {
            // Every lit fixture takes one colour: in fast, hold, ease back out over the last 30%
            // (a held tint stays to its end: for whole parts of a song)
            const k = hit.hold ? smoothstep((t - hit.t) / 0.4) : Math.min(smoothstep(p / 0.08), smoothstep((1 - p) / 0.3));
            for (const key of ['colorA', 'colorB', 'washColor', 'laserColor']) look[key] = mixHex(look[key], hit.color, k);
        } else if (hit.kind === 'burst') {
            // A burst of energy: every group to full, as bright as the rig goes
            look.intensity = Math.max(look.intensity, 1.6);
            look.beams = Math.max(look.beams, 1);
            look.sides = Math.max(look.sides, 1);
            look.floor = Math.max(look.floor, 1);
            look.strobe = Math.max(look.strobe, 1 - p);
        } else if (hit.kind === 'firework') {
            // a firework in the air (dur: its whole life, smoke included)
            (look.fireworks ??= []).push({ ...hit.fw, age: t - hit.t });
        }
    }
    Object.assign(look, effectStates(show, t));
    // The screen strobe moments: the strobe lights fire with the screens, one flash a beat (the fast strobe off)
    if (inScreenStrobe(look)) {
        look.strobe = 0;
        look.strobeBeat = 1;
    }
    return { ...sample, look };
}

// The special effects: each unit's latest firing, still going or dying away
function effectStates(show, t) {
    const out = {};
    const co2 = co2At(show.hits, t);
    if (co2) out.co2 = co2;
    const truss = hitsState(show.hits, t, 'co2Truss', CO2_TRUSS_JETS, CO2_FADE);
    if (truss) out.co2Truss = truss;
    const confetti = hitsState(show.hits, t, 'confetti', CONFETTI_UNITS, CONFETTI_LIFE);
    if (confetti) out.confetti = confetti;
    const streamers = hitsState(show.hits, t, 'streamers', STREAMER_UNITS, STREAMER_LIFE);
    if (streamers) out.streamers = streamers;
    return out;
}

/** The look keys the special effects use (absent while an effect is idle). */
export const EFFECT_KEYS = ['co2', 'co2Truss', 'confetti', 'streamers', 'fireworks'];

/**
 * Only the special effects of a song's show at time `t` (which may be past the song's end): what's
 * still in the air when a song finishes or is stopped (streamers floating down, confetti, a shell's
 * last stars) keeps going until it's done. {} once nothing is left.
 */
export function songEffectsAt(show, t) {
    const out = effectStates(show, t);
    for (const hit of show.hits) {
        if (hit.kind === 'firework' && hit.t <= t && t - hit.t < hit.dur) (out.fireworks ??= []).push({ ...hit.fw, age: t - hit.t });
    }
    return out;
}
