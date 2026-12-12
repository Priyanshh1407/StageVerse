'use client';

// A copy of ../Fixtures.jsx for the festival stages (the homepage keeps using the original, unchanged):
// the only difference is that the heads come from the stage definition (`heads`, from lib/show/stages/rig.js) and the drop focuses on the stage's own centre (`focus`).

import { useLayoutEffect, useMemo, useRef } from 'react';
import { floorOffInCircle } from '@/lib/show/stages/rig';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { easing } from 'maath';
import { hazeBuild } from '@/lib/show/look';
import { createBeamGeometry, createBeamMaterial, createGlowMaterial, createPartMaterial, createRoleUniforms } from './fixtureShader';

export const MOVING_HEAD_URL = '/fixtures/moving-head.glb';

// One job per group, like a real rig. `level` is the look key that switches the group on,
// colours come from the look, and each job moves in its own way.
export const ROLES = {
    // the aerial beams are the rig's centrepiece: denser and brighter than the rest, with more smoke in them
    // (festival: stronger than the homepage's, since the stages are bigger and bloom is off; the aerials
    // sweep half as far, so they stay pointed out at the audience)
    aerial: { level: 'beams', colors: ['colorA', 'colorB'], sweep: 0.5, speed: 1, converge: 1, spread: 1, opacity: 1.8, haze: 0.2 },
    // Side towers keep to their own aim (sidesAim), so wide or mirrored positions never throw them
    // outside the towers; they sweep only a little
    sides: { level: 'sides', colors: ['colorB', 'colorA'], sweep: 0.3, speed: 0.7, converge: 1, spread: 1.1, opacity: 1.5, ownAim: true },
    // On the drop the floor fixtures don't focus: they swing fully sideways
    // (the floor fixtures' bodies are smaller, so the performers stand out; the light is the same)
    // (steady: every cue keeps the floor beams close to the direction of 'Peak · hook', out at the crowd and a
    // little down: see FLOOR below; they take no part in the focus or the drop's sideways throw)
    floor: { level: 'floor', colors: ['colorA', 'colorB'], sweep: 0.6, speed: 1.3, converge: 0, spread: 0.9, opacity: 1.6, scale: 1.6, noWave: true, steady: true },
    // Washes colour the stage: wide, soft, barely moving, never part of the drop's convergence
    wash: { level: 'wash', colors: ['washColor', 'washColor'], sweep: 0.15, speed: 0.35, converge: 0, spread: 4.5, opacity: 0.3 },
    // spots: hard, medium-width beams on the performers, in the show's colours, barely moving
    // (they stay on the performers: a look's lift and wave never move them, so the follow spots from the
    // front-of-house tower never end up in the sky)
    spot: { level: 'wash', colors: ['colorA', 'colorB'], sweep: 0.08, speed: 0.4, converge: 0, spread: 1.7, opacity: 0.9, onPerformer: true },
};

function withFixtureAttributes(geometry, fixtures) {
    const attr = (values, size) => new THREE.InstancedBufferAttribute(new Float32Array(values), size);
    geometry.setAttribute('aBase', attr(fixtures.flatMap((f) => [f.pan, f.tilt]), 2));
    geometry.setAttribute('aPhase', attr(fixtures.map((f) => f.phase), 1));
    geometry.setAttribute('aColorMix', attr(fixtures.map((f) => f.colorMix), 1));
    geometry.setAttribute('aUp', attr(fixtures.flatMap((f) => f.up), 3));
    geometry.setAttribute('aXAxis', attr(fixtures.flatMap((f) => f.xAxis), 3));
    geometry.setAttribute('aIndex', attr(fixtures.map((f, i) => f.beatIndex ?? i), 1));
    return geometry;
}

/** Lens glows are points (not instanced), so the same data goes in as plain attributes. */
function createGlowGeometry(fixtures) {
    const attr = (values, size) => new THREE.BufferAttribute(new Float32Array(values), size);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', attr(fixtures.flatMap((f) => f.position), 3));
    g.setAttribute('aBase', attr(fixtures.flatMap((f) => [f.pan, f.tilt]), 2));
    g.setAttribute('aPhase', attr(fixtures.map((f) => f.phase), 1));
    g.setAttribute('aColorMix', attr(fixtures.map((f) => f.colorMix), 1));
    g.setAttribute('aUp', attr(fixtures.flatMap((f) => f.up), 3));
    g.setAttribute('aXAxis', attr(fixtures.flatMap((f) => f.xAxis), 3));
    g.setAttribute('aIndex', attr(fixtures.map((f, i) => f.beatIndex ?? i), 1));
    return g;
}

// How the beams move toward a new position, sweep or speed: a critically damped spring (like the
// camera's), so every move speeds up and slows down smoothly. Easing straight toward the target
// started each change at full speed (from standing still in one frame), which read as jerky
// whenever a cue snapped (a solo, a slam, a new phrase's look).
const MOVE_TIME = 0.3; // seconds
// the multi-colour focus's colours: a family of six shades around a colour (hue -50 to +50 degrees, 20 apart), as
// saturated and as bright as each other; remembered per colour
const FAMILY_STEPS = [-50, -30, -10, 10, 30, 50];
const families = new Map();
function familyOf(hex) {
    if (families.has(hex)) return families.get(hex);
    const hsl = { h: 0, s: 0, l: 0 };
    new THREE.Color(hex).getHSL(hsl);
    const s = Math.max(0.75, hsl.s);
    const l = Math.min(0.6, Math.max(0.45, hsl.l));
    const out = FAMILY_STEPS.map((d) => `#${new THREE.Color().setHSL((hsl.h + d / 360 + 1) % 1, s, l).getHexString()}`);
    families.set(hex, out);
    return out;
}
// The floor beams' limits in every cue, around 'Peak · hook' (fan 0.9, tilt shift -0.3): how far a cue may fan
// them (never mirrored: a crossing fan threw them outwards), raise or lower them, and swing them side to side
const FLOOR = { fan: [0.8, 1.0], tiltShift: [-0.4, -0.2], sweep: 0.25 };
const floorRange = (shift, range) => (range ? Math.max(range[0], Math.min(range[1], shift)) : shift);
const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));
// The aerial beams' wave (radians): it may swing up and down by up to AERIAL_MAX_WAVE, but the top of the
// swing never rises more than AERIAL_MAX_LIFT above where the beams rest, so they never go over the truss:
// a bigger wave swings further down into the crowd instead
const AERIAL_MAX_WAVE = 0.4;
const AERIAL_MAX_LIFT = 0.12;
const glide = (uniform, target, dt) => easing.damp(uniform, 'value', target, MOVE_TIME, dt);

/** Ease one role's uniforms toward the look; pulse and strobe applied on top, unsmoothed. */
function driveRole(u, role, target, state, delta) {
    const dt = Math.min(delta, 0.1);
    const ease = 1 - Math.exp(-dt * 4);
    const { a, b, ta, tb } = state.colors;
    const hexA = target[role.colors[0]] ?? target.colorA;
    const hexB = target[role.colors[1]] ?? target.colorB;
    if (hexA !== a.hex) { a.hex = hexA; ta.set(hexA); }
    if (hexB !== b.hex) { b.hex = hexB; tb.set(hexB); }

    u.uTime.value += delta;
    // washes barely move, except when a cue lifts them (the washes solo)
    const sweepScale = role === ROLES.wash ? (target.washSweep ?? role.sweep) : role.sweep;
    const mirrored = state.mirror && (target.sidesMirror ?? 0) > 0.5 ? -1 : 1;
    // The circle (look.circle): every beam traces a circle of radius look.circleSize (side to side and up
    // and down together), each a little behind the last, so the whole rig rolls round like a ring. Spots
    // stay on the performers; the washes circle smaller.
    const circle = (target.circle ?? 0) > 0.5 && !role.onPerformer;
    // (tune.floorCircleScale: a stage's floor row traces a smaller circle, so its top stays out over the crowd)
    const radius = (target.circleSize ?? 0.35) * (role === ROLES.wash ? 0.4 : role.steady ? state.tune.floorCircleScale ?? 1 : 1);
    const breathing = (target.fanBreathe ?? 0) > 0.5 && (role === ROLES.aerial || role === ROLES.floor);
    // (a cue with floor keys of its own, floorFan / floorTilt / floorSweep, moves the floor beams outside their
    // usual limits, and aerialTilt lifts or lowers the aerial beams freely: the mainstage's own cues)
    const sweepWanted = role.steady ? (target.floorSweep ?? Math.min(FLOOR.sweep, target.sweep * sweepScale)) : target.sweep * sweepScale;
    // (washes that light the stage (state.tune.washOnStage) barely move: they never swing off it)
    const washCap = role === ROLES.wash && state.tune.washOnStage ? 0.1 : Infinity;
    glide(u.uSweep, Math.min(washCap, circle ? radius * mirrored : breathing ? 0.04 : sweepWanted * mirrored), dt);
    // scissors (look.mirrorSweep): the right side sweeps the opposite way to the left
    glide(u.uMirrorSweep, circle ? 0 : target.mirrorSweep ?? 0, dt);
    // a focus in two colours (look.focusSplit, metres): the two colours meet side by side, not on one white point
    glide(u.uSplit, target.focusSplit ?? 0, dt);
    // (the stage's own: beams fading out just before they meet in a focus, so no white blob where they cross)
    u.uMeetSoft.value = state.tune.meetSoft ?? 0;
    // a focus in many colours (look.focusMulti): every beam one of the palette's colours (look.focusColors), each colour
    // meeting on its own point along a line across the stage, so every colour shows and none piles into a white blob
    const multi = (target.focusMulti ?? 0) > 0.5 && !role.onPerformer && role !== ROLES.wash;
    u.uMulti.value = multi ? 1 : 0;
    if (multi) {
        // (one colour family: six shades either side of the show's first colour, at the same saturation and lightness,
        // so every colour reads as its own beam yet they belong together; a look may name its own: focusColors)
        const palette = target.focusColors ?? familyOf(target.colorA ?? '#ff3df2');
        u.uMultiN.value = Math.min(6, palette.length);
        const key = palette.join();
        if (state.palette !== key) { state.palette = key; palette.slice(0, 6).forEach((hex, i) => u.uMultiColors.value[i].set(hex)); }
        glide(u.uMultiGap, target.focusGap ?? 2.6, dt);
    }
    // The drop focuses every beam on the stage centre at once (no easing: it hits on the beat)
    const drop = target.dropFx ?? 0;
    const converge = Math.max(target.converge, role.sideways ? 0 : drop) * role.converge;
    if (drop > 0.5) u.uConverge.value += (converge - u.uConverge.value) * Math.min(1, delta * 9); // the drop hits on the beat
    else glide(u.uConverge, converge, dt);
    u.uSideways.value = role.sideways ? drop : 0;
    // (washes that light the stage keep to it with the house lights up too, not turned straight down)
    glide(u.uDown, role === ROLES.wash && !state.tune.washOnStage ? target.washDown ?? 0 : 0, dt);
    // Converging beams meet mid-air over the stage, or (focus) on the centre of the stage floor
    const ff = target.focusFloor ?? 0;
    u.uTarget.value.set(state.focus[0], state.focus[1] + 4 - 4 * ff, state.focus[2] - 0.5 * ff);
    // Beat-locked effects: the song's beat when one is playing, otherwise 120 BPM
    state.clock += delta;
    u.uBeat.value = target.beatPos ?? state.clock * 2;
    // (in a circle every beam stays on: alternate and sparkle switched half of them off on every beat)
    u.uAlternate.value += ((circle ? 0 : target.alternate ?? 0) - u.uAlternate.value) * ease;
    u.uSparkle.value += ((circle ? 0 : target.sparkle ?? 0) - u.uSparkle.value) * ease;
    glide(u.uSpeed, target.speed * role.speed, dt);
    // Accumulate the movement position: a speed change alters how fast it moves from where it is
    // (computing sin(time * speed) made beams leap whenever a cue changed the speed)
    state.phase += delta * u.uSpeed.value;
    // (look.floorWave: the floor beams ride the aerials' whole wave in step with them, one ripple through the rig)
    const rippling = role.steady && (target.floorWave ?? 0) > 0.5;
    // On the mainstage (tune.oneRig) the aerial and floor beams are one rig: the floor row always moves on the
    // aerials' clock (on its own, at 1.3x, the two rows drifted apart within a few bars). The other stages keep
    // each row on its own clock, riding the aerials' only with look.floorWave.
    const oneRig = role.steady && state.tune.oneRig;
    if (role === ROLES.aerial) { state.shared.phase = state.phase; state.shared.on = true; }
    u.uPhase.value = (rippling || oneRig) && state.shared.on ? state.shared.phase : state.phase;
    // Side towers: their pan is their crossing angle times (1 + sidesAim): 0 = crossing (rest),
    // -1 = straight at the audience, -2 = flared outside, +0.6 = further across
    const fan = role === ROLES.wash || role === ROLES.spot ? 1 : role.ownAim ? 1 + (target.sidesAim ?? 0)
        : role.steady ? (target.floorFan ?? clamp(Math.abs(target.fan ?? 1), FLOOR.fan)) : target.fan ?? 1;
    // Fan breathe (look.fanBreathe): the aerial and floor rows open out and close in again, in time with the
    // song (open on one beat, closed two beats later), the beams held otherwise: the classic fan-in, fan-out
    // of a festival main stage's rows
    const breathe = (target.fanBreathe ?? 0) > 0.5 && (role === ROLES.aerial || role === ROLES.floor);
    if (breathe) u.uFan.value = fan * (0.3 + 1.1 * (0.5 - 0.5 * Math.cos(((target.beatPos ?? state.clock * 2) * Math.PI) / 2)));
    else glide(u.uFan, fan, dt);
    // the side towers rest a little above level, aimed across at the audience: they take a look's
    // tilt only downward (a "sky" position lifting them into the sky looked wrong)
    // (in a circle the aerials swing up and down 1.5 times as far as side to side: they point out at the crowd, so
    // from the audience their up-and-down is foreshortened, and an even circle read as a flat ellipse)
    // (tune.aerialWave, the desert: its aerials' up-and-down wave scaled down outside a circle, so they ride the sweep
    // pointed out at the crowd instead of bobbing 40-60 degrees; stages without it keep the whole wave)
    const aerialWave = circle ? Math.min(0.6, radius * 1.5) : Math.min(AERIAL_MAX_WAVE, target.tiltWave ?? 0) * (state.tune.aerialWave ?? 1);
    // (in a circle the aerials and side towers ignore the cue's lift: the circle alone sets their height,
    // its top just under where they rest, so they stay below the truss and draw whole circles over the crowd)
    const shift = role.onPerformer ? 0
        : circle && role.ownAim ? -radius * 0.85
        : circle && role === ROLES.aerial ? -Math.max(0, aerialWave - AERIAL_MAX_LIFT)
        : role.ownAim ? Math.max(-0.3, Math.min(0, target.tiltShift ?? 0))
        // (in a circle the floor beams circle round a centre a little up from where they lean, so the whole circle stays
        // in the air over the crowd: from their lean the bottom of the circle came down flat over the heads)
        : role.steady && circle ? (state.tune.floorCircleLift ?? 0)
        // (tune.floorLower, the mainstage: the floor beams a little lower, out at the audience, in every cue;
        // tune.floorRange [lowest, highest]: never up into the sky, never down into the front rows)
        : role.steady ? floorRange((target.floorTilt ?? clamp(target.tiltShift ?? 0, FLOOR.tiltShift)) - (state.tune.floorLower ?? 0), state.tune.floorRange)
        : role === ROLES.aerial && target.aerialTilt !== undefined && !circle ? target.aerialTilt
        : role === ROLES.aerial ? Math.min(0, target.tiltShift ?? 0) - Math.max(0, aerialWave - AERIAL_MAX_LIFT)
            : target.tiltShift ?? 0;
    glide(u.uTiltShift, role === ROLES.wash && state.tune.washOnStage ? Math.min(0, shift) : shift, dt);
    const tiltWave = circle ? (role === ROLES.aerial ? aerialWave : radius)
        : rippling ? target.tiltWave ?? 0
        : role === ROLES.wash && state.tune.washOnStage ? 0
        // (the floor row rides half the aerials' wave, in step: the same ripple, kept low over the crowd)
        : oneRig ? aerialWave * 0.5
        : role.ownAim || role.noWave || role.onPerformer ? 0 : role === ROLES.aerial ? aerialWave : (target.tiltWave ?? 0) * (role === ROLES.wash ? 0.3 : 1);
    glide(u.uTiltWave, tiltWave, dt);
    glide(u.uPhaseSpread, circle ? 1 : target.phaseSpread ?? 0.25, dt);
    // (the smoke in the beams thickens through a song, as the haze does: hazeBuild)
    u.uHaze.value += (Math.min(1, (target.haze + (role.haze ?? 0)) * hazeBuild(target)) - u.uHaze.value) * ease;
    u.uColorA.value.lerp(ta, ease);
    u.uColorB.value.lerp(tb, ease);

    // (the spots follow the washes' level but are show lights: off when the house lights are up)
    const houseOff = role.onPerformer ? 1 - Math.min(1, (target.house ?? 0) * 1.5) : 1;
    // (the floor beams are never dim: whenever a cue has them on at all, at 85% or more of a nearly full intensity;
    // off and blackout stay off)
    // (the spots follow the washes' level, and look.spots on top: off in the beam wipe and the desert's side-tower cues)
    const groupLevel = (target[role.level] ?? 1) * (role.onPerformer ? target.spots ?? 1 : 1);
    // (except in a deliberately dimmed rig, look.dimRig: the homepage's persona stages, where the screen is the focus)
    // (tune.evenLevels, the desert: the aerials, side towers and floor at much the same level whenever they are on,
    // within 85-115% of their average, so no row stands out; the floor's never-dim rule then gives way)
    const even = state.tune.evenLevels && (role === ROLES.aerial || role === ROLES.sides || role === ROLES.floor);
    const keepBright = role.steady && !target.dimRig && !even;
    // (with the aerials on too, the floor beams sit in a similar range to them, 80-115% of their level, so the two
    // rows read as one rig and are only rarely told apart; on their own they keep their never-dim rule)
    const aerialsOn = state.tune.oneRig && (target.beams ?? 0) > 0.05;
    let level = keepBright && groupLevel > 0.05
        ? (aerialsOn ? Math.min(target.beams * 1.15, Math.max(target.beams * 0.8, groupLevel)) : Math.max(0.85, groupLevel))
        : groupLevel;
    const intensity = keepBright && !aerialsOn ? Math.max(0.95, target.intensity) : target.intensity;
    if (even && groupLevel > 0.05) {
        const on = [target.beams, target.sides, target.floor].filter((v) => (v ?? 0) > 0.05);
        const mean = on.reduce((a, v) => a + v, 0) / on.length;
        level = Math.min(mean * 1.15, Math.max(mean * 0.85, groupLevel));
    }
    // the beam wipe (look.beamWipe): the aerial and floor beams on in a band sweeping across the stage; 4 = each way in
    // turn, one a bar
    const wipe = (target.beamWipe ?? 0) > 0 && (role === ROLES.aerial || role === ROLES.floor);
    if (role !== ROLES.sides) u.uWipe.value += ((wipe ? 1 : 0) - u.uWipe.value) * Math.min(1, dt * 8);
    if (wipe) { u.uWipeAxis.value = 0; u.uWipeMode.value = target.beamWipe >= 4 ? 1 + (Math.floor((target.beatPos ?? state.clock * 2) / 4) % 3) : target.beamWipe; }
    // (the screen columns: off whenever the beams focus or converge; in the ping-pong (look.pingPong) the towers and the
    // columns take turns on the beat)
    const columns = state.extraLevel === 'screenColumns';
    const focusing = (target.converge ?? 0) > 0.5;
    let extra = columns ? (focusing ? 0 : target.screenColumns ?? 1) : state.extraLevel ? target[state.extraLevel] ?? 1 : 1;
    // (a stage without screen columns, the mainstage: the left and right side lights take turns instead)
    if (role === ROLES.sides && (target.pingPong ?? 0) > 0.5) {
        const odd = Math.floor(target.beatPos ?? state.clock * 2) % 2 === 1;
        const turn = state.hasColumns ? columns : Boolean(state.mirror);
        extra *= odd === turn ? 1 : 0.04;
    }
    // the side wipes (look.sideWipe): 5 = up each ladder from the bottom, 6 = from the front ladders to the back and back
    if (role === ROLES.sides) {
        const side = target.sideWipe ?? 0;
        u.uWipe.value += ((side > 0 ? 1 : 0) - u.uWipe.value) * Math.min(1, dt * 8);
        if (side === 5) { u.uWipeAxis.value = 1; u.uWipeMode.value = 1; }
        if (side === 6) { u.uWipeAxis.value = 2; u.uWipeMode.value = 1 + (Math.floor((target.beatPos ?? state.clock * 2) / 4) % 2); }
    }
    // (tune.circleFloorOff, the desert: the floor beams fade out while a circle plays, and back after it)
    const floorOut = role === ROLES.floor && floorOffInCircle(state.tune, target) ? 0 : 1;
    const wanted = intensity * (target.master ?? 1) * level * extra * houseOff * state.gain * floorOut;
    state.level += (wanted - state.level) * ease;
    const strobe = role === ROLES.wash ? 0 : target.strobe ?? 0; // strobing is the strobes' job; beams flicker with them
    const flash = (u.uTime.value * 12.5) % 1 < 0.3 ? 1.6 : 0.15;
    // the beat pulse, per role: a look can make the aerial beams pulse harder (pulseBeams) or hold the
    // washes steady (pulseWash 0)
    const pulseGain = role === ROLES.wash ? target.pulseWash ?? 1 : role === ROLES.aerial ? target.pulseBeams ?? 1 : 1;
    // (a strobe cue: the beams dip a little and flicker with the strobes, so the strobe flash reads over them, as on
    // the live stage; on a big festival rig full beams drowned it)
    const dip = 1 - Math.min(1, strobe) * 0.35;
    u.uIntensity.value = state.level * dip * (1 + (target.pulse ?? 0) * 0.7 * pulseGain) * (1 + (flash - 1) * strobe * 0.12);
}

function RoleGroup({ roleName, tuneKey = null, fixtures, parts, map, look, focus, mirror = false, extraLevel = null, tune = {}, shared, hasColumns = false }) {
    const role = ROLES[roleName];
    // (a stage may tune a group: tune[role] = { opacity, length, spread, gain } multipliers, e.g. the mainstage's bigger
    // beams; a split group, e.g. 'floor-screens', may have its own)
    const own = (tuneKey && tune[tuneKey]) || tune[roleName] || {};
    const uniforms = useMemo(() => {
        const u = createRoleUniforms({ spread: role.spread * (own.spread ?? 1), opacity: role.opacity * (own.opacity ?? 1), scale: role.scale ?? 2.3 });
        u.uMap.value = map;
        u.uLength.value = own.length ?? 1;
        u.uAimDown.value = own.aimDown ? 1 : 0;
        // (the beam wipe sweeps across the width this group spans; the side wipes up its height and through its depth)
        u.uWipeHalf.value = Math.max(4, ...fixtures.map((f) => Math.abs(f.position[0]))) + 1;
        const ys = fixtures.map((f) => f.position[1]);
        const zs = fixtures.map((f) => f.position[2]);
        u.uWipeY.value.set(Math.min(...ys) - 0.5, Math.max(...ys) + 0.5);
        u.uWipeZ.value.set(Math.min(...zs) - 0.5, Math.max(...zs) + 0.5);
        return u;
    }, [role, map, own.spread, own.opacity, own.length, own.aimDown, fixtures]);
    const materials = useMemo(() => ({
        base: createPartMaterial(uniforms, 'base'),
        yoke: createPartMaterial(uniforms, 'yoke'),
        head: createPartMaterial(uniforms, 'head'),
        beam: createBeamMaterial(uniforms),
        glow: createGlowMaterial(uniforms),
    }), [uniforms]);
    const geometries = useMemo(() => ({
        base: withFixtureAttributes(parts.base.clone(), fixtures),
        yoke: withFixtureAttributes(parts.yoke.clone(), fixtures),
        head: withFixtureAttributes(parts.head.clone(), fixtures),
        beam: withFixtureAttributes(createBeamGeometry(), fixtures),
        glow: createGlowGeometry(fixtures),
    }), [parts, fixtures]);
    useLayoutEffect(() => () => {
        Object.values(geometries).forEach((g) => g.dispose());
        Object.values(materials).forEach((m) => m.dispose());
    }, [geometries, materials]);

    const group = useRef();
    useLayoutEffect(() => {
        const m = new THREE.Matrix4();
        group.current.children.forEach((mesh) => {
            if (!mesh.isInstancedMesh) return;
            fixtures.forEach((f, i) => mesh.setMatrixAt(i, m.makeTranslation(...f.position)));
            mesh.instanceMatrix.needsUpdate = true;
        });
    }, [fixtures]);

    const state = useRef({ focus, mirror, extraLevel, tune, shared, hasColumns, gain: own.gain ?? 1, level: 1, phase: 0, clock: 0, colors: { a: {}, b: {}, ta: new THREE.Color(), tb: new THREE.Color() } });
    useFrame((_, delta) => {
        const mesh = group.current?.children[0];
        if (mesh) driveRole(mesh.material.uniforms, role, look.current, state.current, delta);
    });

    const n = fixtures.length;
    return (
        <group ref={group}>
            <instancedMesh args={[geometries.base, materials.base, n]} frustumCulled={false} />
            <instancedMesh args={[geometries.yoke, materials.yoke, n]} frustumCulled={false} />
            <instancedMesh args={[geometries.head, materials.head, n]} frustumCulled={false} />
            <instancedMesh args={[geometries.beam, materials.beam, n]} frustumCulled={false} />
            <points geometry={geometries.glow} material={materials.glow} frustumCulled={false} />
        </group>
    );
}

/**
 * Every moving head on the rig, grouped by job. Five draw calls per group (base, yoke, head,
 * beam, lens glow), whatever the fixture count.
 */
export default function StageHeads({ heads, look, focus = [0, 1.8, -8], screenBeamsX = null, tune = {} }) {
    // the aerials' movement position, shared so the floor can ride their wave in step (look.floorWave)
    const shared = useMemo(() => ({ phase: 0 }), []);
    const { nodes, materials } = useGLTF(MOVING_HEAD_URL);
    const parts = useMemo(() => ({ base: nodes.Base_0.geometry, yoke: nodes.Support_0.geometry, head: nodes.Head_0.geometry }), [nodes]);
    const map = Object.values(materials)[0].map;
    // every role is one group, except the side towers: left and right are separate groups, so the
    // right one can sweep the opposite way (look.sidesMirror)
    const groups = useMemo(() => Object.keys(ROLES).flatMap((r) => {
        const list = heads.filter((f) => f.role === r);
        if (!list.length) return [];
        // the floor heads under the side screens (beyond screenBeamsX) are their own group: look.sideScreenBeams switches them
        if (r === 'floor' && screenBeamsX) {
            const under = list.filter((f) => Math.abs(f.position[0]) >= screenBeamsX);
            const rest = list.filter((f) => Math.abs(f.position[0]) < screenBeamsX);
            return [{ key: 'floor', role: r, list: rest }, { key: 'floor-screens', role: r, list: under, extraLevel: 'sideScreenBeams', tuneKey: 'floor-screens' }].filter((g) => g.list.length);
        }
        if (r !== 'sides') return [{ key: r, role: r, list }];
        // (the beam columns beside the side screens, beyond screenBeamsX, are their own groups: off in a focus, and
        // taking turns with the towers in the ping-pong: extraLevel 'screenColumns')
        const towers = screenBeamsX ? list.filter((f) => Math.abs(f.position[0]) < screenBeamsX) : list;
        const columns = screenBeamsX ? list.filter((f) => Math.abs(f.position[0]) >= screenBeamsX) : [];
        const sides = (from, key, extra) => [
            { key: `${key}-left`, role: r, list: from.filter((f) => f.position[0] < 0), extraLevel: extra, tuneKey: key },
            { key: `${key}-right`, role: r, list: from.filter((f) => f.position[0] >= 0), mirror: true, extraLevel: extra, tuneKey: key },
        ];
        return [...sides(towers, 'sides', null), ...sides(columns, 'sides-screens', 'screenColumns')].filter((g) => g.list.length);
    }), [heads, screenBeamsX]);
    const hasColumns = groups.some((g) => g.extraLevel === 'screenColumns');

    return groups.map((g) => (
        <RoleGroup key={`${g.key}-${g.list.length}`} roleName={g.role} tuneKey={g.tuneKey} fixtures={g.list} parts={parts} map={map} look={look} focus={focus} mirror={g.mirror} extraLevel={g.extraLevel} tune={tune} shared={shared} hasColumns={hasColumns} />
    ));
}

useGLTF.preload(MOVING_HEAD_URL);
