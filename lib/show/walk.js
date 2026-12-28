// Walking round in the crowd during a song (the "Walk" view): where the visitor stands and looks, kept inside the
// audience's area of the stage that is playing, and how the music sounds from there. Pure functions, in the stage's
// own space (x across, z towards the back, the stage at -z); `place` ({ position, turn }) puts that on the festival
// grounds, null for the homepage's own stage.
//
// The fly-in: on picking the view the camera rises from where it was to high over the crowd and comes down into it,
// at eye height in the middle of the crowd (walkFlight), then the visitor walks (stepWalk).

import { toGround } from './stages/festival.js';
import { roomAmount } from './venueSound.js';

export const EYE = 1.7;          // eye height (m)
export const SPEED = 4.2;        // walking pace, a brisk walk through a crowd (m/s)
export const TURN = 0.0045;      // radians per pixel of dragging
export const FLIGHT = 2.6;       // the fly-in (s)
const PITCH = [-0.45, 0.75];     // how far down and up the visitor can look

// how far behind the barrier the eyes stay (a step back from it: the camera never reaches through it)
const BARRIER_GAP = 0.9;

/**
 * Where the visitor may walk: the audience's area, a little wider and a stretch behind its last rows. With the
 * stage's crowd barrier ({ width, z }), never past it: always behind it, and no wider than it (so never round its
 * ends to the front either).
 */
export function walkBounds(area, barrier = null) {
    const b = { x: area.x + 3, z0: area.z0, z1: area.z1 + 8 };
    if (barrier) {
        b.x = Math.min(b.x, barrier.width / 2 - 0.6);
        b.z0 = Math.max(b.z0, barrier.z + BARRIER_GAP);
    }
    return b;
}

/** A new walk: in the middle of the crowd, facing the stage, looking a little up at it. */
export function startWalk(area) {
    return { x: 0, z: area.z0 + (area.z1 - area.z0) * 0.45, yaw: 0, pitch: 0.12 };
}

/**
 * One frame of walking. `input`: { forward, side } (-1..1 each: keys or the joystick), { lookX, lookY } (pixels
 * dragged since the last frame). The walk turns with the drag, moves at a walking pace (never faster diagonally)
 * and stays inside `bounds`. Returns the walk (changed in place).
 */
export function stepWalk(walk, input, dt, bounds) {
    walk.yaw -= (input.lookX ?? 0) * TURN;
    walk.pitch = Math.min(PITCH[1], Math.max(PITCH[0], walk.pitch - (input.lookY ?? 0) * TURN));
    let f = input.forward ?? 0;
    let s = input.side ?? 0;
    const len = Math.hypot(f, s);
    if (len > 1) { f /= len; s /= len; }
    const step = SPEED * Math.min(dt, 0.1);
    // (facing yaw 0 is towards the stage, -z; right is +x)
    const sin = Math.sin(walk.yaw);
    const cos = Math.cos(walk.yaw);
    walk.x += (-sin * f + cos * s) * step;
    walk.z += (-cos * f - sin * s) * step;
    walk.x = Math.min(bounds.x, Math.max(-bounds.x, walk.x));
    walk.z = Math.min(bounds.z1, Math.max(bounds.z0, walk.z));
    return walk;
}

const ground = (place, p) => (place ? toGround(place, p) : p);

/** The camera for a walk: at eye height where the visitor stands, looking where they look (on the grounds). */
export function walkView(walk, place = null) {
    const pos = [walk.x, EYE, walk.z];
    const c = Math.cos(walk.pitch);
    const target = [walk.x - Math.sin(walk.yaw) * c * 10, EYE + Math.sin(walk.pitch) * 10, walk.z - Math.cos(walk.yaw) * c * 10];
    return { pos: ground(place, pos), target: ground(place, target) };
}

const smooth = (k) => { const t = Math.min(1, Math.max(0, k)); return t * t * (3 - 2 * t); };
const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);

/**
 * The fly-in, `t` seconds after picking the view: from where the camera was (`from`: { pos, target }, world) up over
 * the crowd and down to the walk's first spot, looking at the stage on the way. Null once it has landed.
 */
export function walkFlight(t, from, walk, area, place = null) {
    if (t >= FLIGHT) return null;
    const k = smooth(t / FLIGHT);
    const end = walkView(walk, place);
    const over = ground(place, [0, 30, area.z1 + 4]);
    // (a curve through the point over the crowd: up and over, then down into it)
    const a = mix(from.pos, over, k);
    const b = mix(over, end.pos, k);
    const pos = mix(a, b, k);
    const stage = ground(place, [0, 6, area.z0 - 10]);
    const target = mix(mix(from.target, stage, smooth(k * 2)), end.target, smooth(k * 2 - 1));
    return { pos, target };
}

/**
 * How the music sounds where the visitor stands (the PA at the front of the stage, x 0, z `front`): quieter and
 * duller further back, panned towards the side the stage is on, a little duller still when facing away from it.
 * { gain 0.5..1, pan -1..1 (left..right), cutoff Hz, bass/mud/presence dB }.
 * Close to the stage the bass is up but kept clean: a punch around 60 Hz (not a broad shelf, which swelled the
 * 150-350 Hz "mud" too), that mud band cut a little, the vocals and the attack (~3 kHz) lifted a little so they cut
 * through, and the level trimmed so the boost has room (the chain ends in a limiter: components/home/show/spatialAudio.js).
 */
export function walkSound(walk, front = 0) {
    const dx = -walk.x;
    const dz = front - walk.z;
    const dist = Math.hypot(dx, dz) || 1;
    const sin = Math.sin(walk.yaw);
    const cos = Math.cos(walk.yaw);
    const ahead = (dx * -sin + dz * -cos) / dist;      // 1 straight ahead, -1 behind
    const right = (dx * cos + dz * -sin) / dist;       // 1 to the right, -1 to the left
    const far = Math.min(1, Math.max(0, (dist - 8) / 60));
    return {
        gain: Math.min(1, Math.max(0.5, 1.15 - dist / 90)) * walkClarity(walkBass(dist)).trim,
        pan: Math.max(-0.75, Math.min(0.75, right * 0.75)),
        cutoff: Math.round(20000 * Math.pow(0.3, far) * (0.7 + 0.3 * Math.max(0, ahead))),
        bass: Math.round(walkBass(dist) * 10) / 10,
        // (more of the venue's room the further back: lib/show/venueSound.js)
        room: roomAmount(far),
        ...walkClarity(walkBass(dist)),
    };
}

/**
 * The bass (dB, a low shelf under ~120 Hz) `dist` metres from the PA: right in front of the subwoofers it thumps
 * (+8 dB within 8 m), easing to the song as mixed by the middle of the crowd (0 dB from 20 m), a little thinner at the
 * very back (down to -3 dB by 60 m), where the treble already dulls too (walkSound's cutoff).
 */
export function walkBass(dist) {
    if (dist <= 8) return 8;
    if (dist <= 20) return 8 * (1 - (dist - 8) / 12);
    return -3 * Math.min(1, (dist - 20) / 40);
}

/**
 * Keeping a bass boost clear (from the bass boost in dB): the low-mid cut (dB, around 300 Hz), the presence lift
 * (dB, around 3 kHz) and the level trim (a factor on the gain, for headroom). Nothing when the bass isn't boosted.
 */
export function walkClarity(bass) {
    const up = Math.max(0, bass);
    return {
        mud: up > 0 ? Math.round(-0.45 * up * 10) / 10 : 0,
        presence: Math.round(0.3 * up * 10) / 10,
        trim: Math.round(Math.pow(10, (-0.3 * up) / 20) * 1000) / 1000,
    };
}

/** How close to the stage (1 at the subwoofers, within 8 m; 0 from 26 m back): how much the subs' fronts show. */
export function walkNear(walk, front = 0) {
    const dist = Math.hypot(walk.x, front - walk.z);
    return Math.min(1, Math.max(0, (26 - dist) / 18));
}

// How much the subwoofers' fronts show right now (0..1): set each frame by the Walk view (ShowStage), 0 out of it;
// read by the PA on every stage (PaSystem, StagePa)
export const subGlow = { value: 0 };
