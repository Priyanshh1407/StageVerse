'use client';

import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { EffectComposer } from '@react-three/postprocessing';
import { BlendFunction, DepthOfFieldEffect, Effect, EffectAttribute, MaskFunction } from 'postprocessing';
import * as THREE from 'three';
import { MAIN_WALL } from './LedWall';
import { BLUR, PERFORMER, RAYS, blurFor, patchShader, raysFor } from './highFinish';

// The finish for stronger machines (quality "high": the top tier with Effects: Full, or ?quality=high). The canvas
// also renders at twice the resolution there, with 4x multisampling (the smoother edges, ShowStage.jsx).
// - god rays: the main LED wall's bright light (its logo and text, the brightest visuals) smeared outward from the
//   wall's centre over the picture, as bright as the wall is lit
// - background blur: a lens's depth of field on the performer, when the show's camera is close to the stage (none
//   in wide shots, the Walk view and the artist's view; only on this stage, not the ones on the grounds)
// The stage's own shaders get a colour fix for the composer (patchShader, highFinish.js), so the picture keeps its
// blacks and colours: checked side by side, the same moment with the finish on and off. No tone mapping is added.

const RAYS_FRAGMENT = /* glsl */ `
    uniform vec2 uCentre;      // the wall's centre on screen (0..1)
    uniform vec4 uRect;        // the wall's outline on screen: min x, min y, max x, max y
    uniform float uStrength;   // 0: none
    uniform float uThreshold;
    uniform float uLength;
    uniform float uDecay;
    #define SAMPLES ${RAYS.samples}
    vec3 bright(vec2 p) {
        if (p.x < uRect.x || p.y < uRect.y || p.x > uRect.z || p.y > uRect.w) return vec3(0.0);
        vec3 c = texture2D(inputBuffer, p).rgb;
        return max(c - uThreshold, 0.0);
    }
    void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        if (uStrength < 0.001) { outputColor = inputColor; return; }
        vec2 stride = (uv - uCentre) * uLength / float(SAMPLES);
        vec2 p = uv;
        float w = 1.0;
        vec3 sum = vec3(0.0);
        for (int i = 0; i < SAMPLES; i++) {
            p -= stride;
            sum += bright(p) * w;
            w *= uDecay;
        }
        outputColor = vec4(inputColor.rgb + sum * uStrength / float(SAMPLES) * 4.0, inputColor.a);
    }
`;
/** God rays: the LED wall's bright light smeared out from its centre, added over the picture. */
class WallRaysEffect extends Effect {
    constructor() {
        super('WallRaysEffect', RAYS_FRAGMENT, {
            blendFunction: BlendFunction.NORMAL,
            attributes: EffectAttribute.CONVOLUTION,
            uniforms: new Map([
                ['uCentre', new THREE.Uniform(new THREE.Vector2(0.5, 0.5))],
                ['uRect', new THREE.Uniform(new THREE.Vector4(0, 0, 0, 0))],
                ['uStrength', new THREE.Uniform(0)],
                ['uThreshold', new THREE.Uniform(RAYS.threshold)],
                ['uLength', new THREE.Uniform(RAYS.length)],
                ['uDecay', new THREE.Uniform(RAYS.decay)],
            ]),
        });
    }
}

// the wall's corners and centre, in the world
const [WX, WY, WZ] = MAIN_WALL.position;
const [WW, WH] = MAIN_WALL.size;
const CORNERS = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sy]) => new THREE.Vector3(WX + sx * WW / 2, WY + sy * WH / 2, WZ));
const CENTRE = new THREE.Vector3(WX, WY, WZ);
const v = new THREE.Vector3();
const toScreen = (p, camera) => { v.copy(p).project(camera); return [(v.x + 1) / 2, (v.y + 1) / 2, v.z]; };

/** Point the rays at the wall as the camera sees it, as strong as the wall is lit (none when it is behind). */
function aimRays(effect, camera, level) {
    const u = effect.uniforms;
    const [cx, cy, cz] = toScreen(CENTRE, camera);
    if (cz > 1 || cz < -1) { u.get('uStrength').value = 0; return; }
    let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
    for (const c of CORNERS) {
        const [x, y] = toScreen(c, camera);
        x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    }
    u.get('uCentre').value.set(cx, cy);
    u.get('uRect').value.set(x0, y0, x1, y1);
    u.get('uStrength').value = RAYS.strength * level;
}

/** The depth of field, focused on the performer, with no blur to start. */
function makeBlur(camera) {
    const effect = new DepthOfFieldEffect(camera, { focusDistance: 25, focusRange: BLUR.range, bokehScale: 0, resolutionScale: 0.5 });
    // (as @react-three/postprocessing's own DepthOfField sets it: the blurred far layer keeps the picture's alpha)
    effect.maskPass.maskFunction = MaskFunction.MULTIPLY_RGB_SET_ALPHA;
    effect.target = new THREE.Vector3(...PERFORMER);
    effect.userData = { bokeh: 0 };
    return effect;
}

/** Ease the blur towards `want` (about half a second). */
function easeBlur(effect, want, delta) {
    const st = effect.userData;
    st.bokeh += (want - st.bokeh) * Math.min(1, delta * 4);
    effect.bokehScale = st.bokeh < 0.01 ? 0 : st.bokeh;
}

const patchAll = (scene) => scene.traverse((o) => {
    const m = o.material;
    if (Array.isArray(m)) m.forEach(patchShader); else if (m) patchShader(m);
});
// (new shaders appear as the show goes on: fireworks, a stage's rig on the grounds; checked about twice a second)
const PATCH_EVERY = 0.5;

export default function HighPost({ look, control }) {
    const camera = useThree((st) => st.camera);
    const scene = useThree((st) => st.scene);
    const since = useRef(PATCH_EVERY);
    const rays = useMemo(() => new WallRaysEffect(), []);
    const blur = useMemo(() => makeBlur(camera), [camera]);
    useEffect(() => () => { rays.dispose(); blur.dispose(); }, [rays, blur]);

    useFrame(({ camera: cam }, delta) => {
        since.current += delta;
        if (since.current >= PATCH_EVERY) { since.current = 0; patchAll(scene); }
        const lk = look?.current;
        const c = control?.current;
        // the shafts: as strong as the wall is lit, on this stage only (not at the stages on the grounds)
        aimRays(rays, cam, c?.siteKey ? 0 : raysFor(lk));
        // the blur: eased in and out over about half a second
        const want = blurFor(cam.position.distanceTo(blur.target), { song: c?.mode === 'song', site: c?.siteKey ?? null, view: c?.view ?? 'show' });
        easeBlur(blur, want, delta);
    });

    return (
        <EffectComposer multisampling={4}>
            <primitive object={blur} />
            <primitive object={rays} />
        </EffectComposer>
    );
}
