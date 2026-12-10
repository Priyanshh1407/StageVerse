import * as THREE from 'three';
import { effectsFull } from '@/lib/show/effectsSetting';

// The sky over the stages (the homepage's festival grounds and each stage's test page): an original, procedural
// night sky drawn in one shader on a sphere round the scene, no pictures to load. Instead of a plain gradient into a
// black void:
// - a sky that is deep blue at the zenith and glows softly along the horizon (the light of the festival and of a
//   distant town), or (the desert stage) a sunset that darkens to night as a song builds
// - clouds drifting slowly across it, dark, lit from below by that glow and by the show's own colours: the brighter
//   the show, the more its colours light the undersides, most of all low over the stage
// - stars twinkling in the clear parts
// - a horizon: a line of hills and trees with a few distant lights and a blinking mast (the desert: a low line of
//   dunes, its own mountains and palms stand in front of it), and the rest of the festival on it: two more stages
//   glowing, two searchlights sweeping the sky and (not on the desert, which has its own) a lit ferris wheel
// - over the stage the beams light the clouds; a firework lights the whole sky for a moment
// `look`: the show's look ({ current }), for the colours that light the clouds.

const VERTEX = /* glsl */ `
    varying vec3 vDir;
    void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;

const FRAGMENT = /* glsl */ `
    uniform float uTime;
    uniform float uDusk;        // 0 night .. 1 sunset
    uniform float uDesert;      // 1: the desert's flat horizon of dunes
    uniform vec3 uGlow;         // the show's colours, by how bright it is
    uniform vec3 uFlash;        // a firework's light
    uniform vec3 uToStage;      // the direction to the stage
    uniform float uLite;        // 1: the Light effects setting
    varying vec3 vDir;

    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
    }
    float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + vec2(17.0, 9.0); a *= 0.5; }
        return v;
    }

    void main() {
        vec3 d = normalize(vDir);
        float up = d.y;
        float az = atan(d.x, d.z);

        // the sky's colour: a deep blue overhead, a glow along the horizon (or the sunset)
        vec3 horizonN = vec3(0.055, 0.06, 0.12);
        vec3 zenithN = vec3(0.006, 0.009, 0.024);
        vec3 horizonD = vec3(1.0, 0.5, 0.26);
        vec3 zenithD = vec3(0.21, 0.09, 0.33);
        vec3 horizon = mix(horizonN, horizonD, uDusk);
        vec3 zenith = mix(zenithN, zenithD, uDusk * 0.7);
        float h = clamp(up, 0.0, 1.0);
        vec3 col = mix(horizon, zenith, pow(h, 0.42));
        // (the festival's and the town's light: a warm band just over the horizon, and the show's colours in it)
        float band = exp(-h * 14.0);
        col += (vec3(0.09, 0.055, 0.075) * (1.0 - uDusk) + uGlow * 0.14) * band;

        // stars, in the clear sky (fewer towards the horizon and at sunset)
        vec2 g = vec2(az * 140.0, asin(h) * 140.0);
        vec2 cell = floor(g);
        float s = hash(cell);
        float star = step(0.9965, s) * smoothstep(0.32, 0.05, length(fract(g) - 0.5));
        // (at sunset they come out one by one: each star at its own moment as the sky darkens)
        float comesOut = fract(s * 91.7) * 0.85;
        star *= (0.55 + 0.45 * sin(uTime * (1.5 + s * 3.0) + s * 60.0)) * smoothstep(0.04, 0.3, h) * smoothstep(comesOut, comesOut + 0.12, 1.0 - uDusk);

        // (the Light effects setting: no clouds and no festival on the horizon, the stars stay)
        if (uLite > 0.5) col += star;
        else {
            // the clouds: on a layer overhead (closer together towards the horizon), drifting slowly
            vec2 uv = d.xz / (h + 0.12) * 0.55 + vec2(uTime * 0.006, uTime * 0.0025);
            float c = fbm(uv);
            float cover = smoothstep(0.42, 0.78, c) * smoothstep(0.0, 0.1, h);
            // (dark, lit from below: by the horizon's glow or the sunset, and by the show, most of all low in the sky)
            vec3 under = mix(vec3(0.012, 0.014, 0.024), horizon * 1.25, 0.35 + 0.4 * uDusk);
            vec3 cloud = under + uGlow * (0.4 * exp(-h * 2.2) + 0.07) * (0.6 + 0.9 * smoothstep(0.5, 0.9, c));
            // (over the stage the beams hit the clouds: bright patches there, moving as the beams sweep)
            vec2 flatDir = normalize(d.xz + vec2(1e-5));
            float over = pow(max(0.0, dot(flatDir, normalize(uToStage.xz))), 10.0) * smoothstep(0.03, 0.25, h) * smoothstep(0.85, 0.35, h);
            float hits = 0.55 + 0.45 * sin(az * 38.0 + uTime * 0.9) * sin(h * 21.0 - uTime * 0.6);
            cloud += uGlow * over * hits * 0.9;
            // (a firework lights the whole sky for a moment, the clouds most)
            cloud += uFlash * 0.9;
            col += uFlash * 0.12 * smoothstep(-0.02, 0.4, h);
            col = mix(col + star * 1.3, cloud, cover * 0.92);

            // the rest of the festival on the horizon: two more stages glowing, searchlights sweeping, a lit ferris wheel
            float pulse = 0.75 + 0.25 * sin(uTime * 2.4);
            for (int i = 0; i < 2; i++) {
                float at = i == 0 ? 2.25 : -2.55;
                float da = mod(az - at + 3.14159, 6.28318) - 3.14159;
                vec3 hue = i == 0 ? vec3(0.9, 0.2, 0.8) : vec3(0.15, 0.6, 1.0);
                hue = mix(hue, hue.zxy, 0.5 + 0.5 * sin(uTime * 0.3 + float(i) * 2.0));
                col += hue * exp(-da * da / 0.006 - h * h / 0.003) * 0.3 * (i == 0 ? pulse : 1.0 - pulse * 0.4);
            }
            for (int i = 0; i < 2; i++) {
                float at = i == 0 ? 2.05 : -1.95;
                float lean = sin(uTime * (0.35 + 0.1 * float(i)) + float(i) * 2.5) * 0.45;
                float da = mod(az - at + 3.14159, 6.28318) - 3.14159 - h * tan(lean) * 1.6;
                float w = 0.004 + h * 0.03;
                col += vec3(0.55, 0.65, 0.9) * exp(-da * da / (w * w)) * smoothstep(0.8, 0.0, h) * 0.22;
            }
            {
                float at = -2.2;
                float da = mod(az - at + 3.14159, 6.28318) - 3.14159;
                vec2 wp = vec2(da * 0.8, up - 0.075);
                float r = length(wp);
                float ang = atan(wp.y, wp.x) - uTime * 0.15;
                float lamp = smoothstep(0.003, 0.0, abs(r - 0.055)) * smoothstep(0.5, 0.9, 0.5 + 0.5 * cos(ang * 16.0));
                float spoke = smoothstep(0.0012, 0.0, abs(r * sin(fract(ang / 0.785) * 0.785 - 0.39))) * step(r, 0.055) * 0.25;
                vec3 wc = 0.5 + 0.5 * cos(vec3(0.0, 2.1, 4.2) + ang * 2.0 + uTime);
                col += wc * (lamp * 0.9 + spoke * 0.4) * (1.0 - uDesert);
            }
        }

        // the horizon: hills and a tree line (the desert: low dunes), dark against the sky
        float hills = 0.008 + 0.026 * fbm(vec2(az * 2.2, 3.0));
        float trees = 0.004 * smoothstep(0.35, 0.75, noise(vec2(az * 260.0, 1.0))) * step(0.35, noise(vec2(az * 9.0, 7.0)));
        float ridge = mix(hills + trees, 0.004 + 0.006 * fbm(vec2(az * 3.0, 11.0)), uDesert);
        if (up < ridge) {
            col = mix(vec3(0.006, 0.007, 0.012), horizon * 0.18, 0.5) + uGlow * 0.015;
            // a few distant lights on the hills, and a mast's red light blinking (not on the desert)
            vec2 lg = vec2(az * 400.0, up * 400.0);
            float lit = step(0.985, hash(floor(lg))) * smoothstep(0.35, 0.0, length(fract(lg) - 0.5)) * step(up, ridge - 0.002);
            col += vec3(1.0, 0.75, 0.45) * lit * 0.5 * (1.0 - uDesert);
            float mast = smoothstep(0.004, 0.0, length(vec2((az - 0.9) * 2.0, up - ridge - 0.004))) * step(0.5, fract(uTime * 0.5));
            col += vec3(1.0, 0.1, 0.05) * mast * (1.0 - uDesert);
        }
        // below the horizon (under the ground's edge): the ground, dark
        if (up < 0.0) col = vec3(0.006, 0.007, 0.01);
        gl_FragColor = vec4(col, 1.0);
    }
`;

/** The sky's material: `desert` for the flat horizon. Its uniforms are set each frame by updateSky. */
export function createSkyMaterial({ desert = false } = {}) {
    return new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        uniforms: {
            uTime: { value: 0 },
            uDusk: { value: 0 },
            uDesert: { value: desert ? 1 : 0 },
            uGlow: { value: new THREE.Color(0, 0, 0) },
            uFlash: { value: new THREE.Color(0, 0, 0) },
            uToStage: { value: new THREE.Vector3(0, 0, -1) },
            uLite: { value: 0 },
        },
    });
}

const tmpA = new THREE.Color();
const tmpB = new THREE.Color();
/**
 * One frame of the sky: the time, the sunset (0..1) and the show's colours lighting the clouds, by how bright it is
 * (eased, so a strobe doesn't flicker the whole sky).
 */
export function updateSky(material, { time, dusk = 0, look, delta = 0.016, firework = null }) {
    const u = material.uniforms;
    u.uTime.value = time;
    u.uDusk.value = dusk;
    u.uLite.value = effectsFull() ? 0 : 1;
    // (a firework's light: straight on, no easing, it is a flash)
    if (firework && firework.level > 0) u.uFlash.value.copy(firework.color).multiplyScalar(firework.level * 0.5);
    else u.uFlash.value.multiplyScalar(Math.max(0, 1 - delta * 6));
    const l = look?.current;
    if (!l) return;
    const level = Math.min(1.2, (l.master ?? 1) * (l.intensity ?? 1) * Math.max(l.beams ?? 0, l.wash ?? 0, (l.laser ?? 0) * 0.6));
    tmpA.set(l.colorA ?? '#000000').lerp(tmpB.set(l.colorB ?? '#000000'), 0.5).multiplyScalar(level);
    u.uGlow.value.lerp(tmpA, Math.min(1, delta * 1.5));
}
