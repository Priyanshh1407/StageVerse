'use client';

import { useEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { EffectComposer, Bloom, BrightnessContrast, HueSaturation, Noise, SMAA, Vignette } from '@react-three/postprocessing';
import * as THREE from 'three';
import { sceneFlash } from './flash';

// The picture's finish, on the homepage and the stages' test pages (one composer; its effects run as one pass):
// - the glow round every light: a little wider and softer than it was, so lights bloom into the haze
// - a touch more contrast, for deeper blacks round the light
// - a soft vignette, drawing the eye to the stage
// - a faint film grain, which also hides the banding of dark gradients (the sky, the haze)
// - edge anti-aliasing: without it thin truss bracing and fixture details sparkle
// - strobes and blinders burn the whole picture white-hot for their flash: brighter, its colours washed out
// `film`: the vignette and grain (cheap; off for a plain picture). `look`, `blinders`, `control`: for the flash
// (control: the homepage's festival grounds, whose stages flash the room too).
const CONTRAST = 0.1;

export default function ShowPost({ film = true, look = null, blinders = 8, control = null }) {
    const grade = useRef();
    const wash = useRef();
    useFrame(({ clock }) => {
        if (!look?.current || !grade.current || !wash.current) return;
        const flash = Math.min(1.5, sceneFlash(look.current, control, clock.elapsedTime, blinders).total);
        grade.current.brightness = Math.min(0.16, flash * 0.07);
        grade.current.contrast = CONTRAST - Math.min(0.08, flash * 0.04);
        wash.current.saturation = -Math.min(0.6, flash * 0.35);
    });
    return (
        <EffectComposer multisampling={0}>
            <Bloom mipmapBlur luminanceThreshold={0.3} luminanceSmoothing={0.25} intensity={1.1} radius={0.85} resolutionScale={0.5} />
            <BrightnessContrast ref={grade} contrast={CONTRAST} />
            <HueSaturation ref={wash} saturation={0} />
            {film && <Vignette offset={0.32} darkness={0.62} />}
            {film && <Noise premultiply opacity={0.4} />}
            <SMAA />
        </EffectComposer>
    );
}

/** How hard the camera shakes now: on a drop, and a little on every beat of a full-on peak. */
function shakeOf(look) {
    if (!look || look.beatPos === undefined) return 0;
    const peak = (look.crowd ?? 0) >= 1 ? Math.min(1, (look.pulse ?? 0) / Math.max(0.15, look.pulseAmount ?? 0.4)) * 0.35 : 0;
    return Math.min(1, (look.dropFx ?? 0) + peak) * (look.master ?? 1);
}

const shake = new THREE.Euler();
const turn = new THREE.Quaternion();
/**
 * A slight handheld shake on drops, as if filmed from the crowd: the camera is turned a hair just for the picture
 * (from the scene's onBeforeRender, after every camera controller has run) and turned back after it, so whatever
 * steers the camera (the song camera, the orbit controls, the scroll) never sees it. `control`: the homepage's
 * festival grounds, where the stage the playground is at plays its own look.
 */
export function CameraShake({ look, control = null }) {
    const state = useRef({ amount: 0, time: 0, saved: new THREE.Quaternion(), on: false, scene: null, restore: null });
    useFrame(({ clock, scene }, delta) => {
        const st = state.current;
        if (st.scene !== scene) hookScene(st, scene);
        const own = shakeOf(look?.current);
        const site = control?.current?.siteLook ? shakeOf(control.current.siteLook) : 0;
        const want = Math.max(own, site);
        // (it hits at once and settles over about half a second)
        st.amount = want > st.amount ? want : st.amount + (want - st.amount) * Math.min(1, delta * 4);
        st.time = clock.elapsedTime;
    });
    useEffect(() => () => state.current.restore?.(), []);
    return null;
}

/** Turn the camera for the picture only: on the scene's render hooks (the old hooks kept, put back by st.restore). */
function hookScene(st, scene) {
    st.restore?.();
    const before = scene.onBeforeRender;
    const after = scene.onAfterRender;
    scene.onBeforeRender = (renderer, s, camera) => {
        if (st.amount < 0.01 || !camera) return;
        const t = st.time;
        const a = st.amount * 0.006;
        shake.set(
            a * (Math.sin(t * 23.0) * 0.6 + Math.sin(t * 37.0) * 0.4),
            a * (Math.sin(t * 19.0 + 1.3) * 0.6 + Math.sin(t * 31.0 + 0.7) * 0.4),
            a * 0.5 * Math.sin(t * 13.0 + 2.1),
        );
        st.saved.copy(camera.quaternion);
        camera.quaternion.multiply(turn.setFromEuler(shake));
        camera.updateMatrixWorld();
        st.on = true;
    };
    scene.onAfterRender = (renderer, s, camera) => {
        if (!st.on || !camera) return;
        camera.quaternion.copy(st.saved);
        camera.updateMatrixWorld();
        st.on = false;
    };
    st.scene = scene;
    st.restore = () => { scene.onBeforeRender = before; scene.onAfterRender = after; st.scene = null; st.restore = null; };
}
