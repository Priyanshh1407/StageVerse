// A copy of ../fixtureShader.js for the festival stages (the homepage keeps the original, unchanged), with
// uMirrorSweep (each side sweeps the opposite way: scissors), uSplit (a focus in two colours meets at two
// points side by side), uLength (longer beams on a bigger stage), and a rig whose group is turned (a stage on the
// homepage's festival grounds facing another way) aims in its own turned frame.
import * as THREE from 'three';

// Moving heads drawn from a real fixture model (public/fixtures/moving-head.glb) plus fake
// volumetric beams, with no real lights. Each fixture group (role) is a handful of instanced
// draw calls (base, yoke, head, beam, lens glow) sharing one uniforms object.
//
// All movement happens on the GPU. For each fixture the shader works out where it should point
// (sweep, convergence), solves the pan and tilt that aim the model's lens there, then:
//   base  stays put, yoke rotates by pan, head rotates by tilt then pan,
//   beam  starts at the lens and goes along the aim, lens glow flares when aimed at the camera.
//
// Model space (as authored): Z up, lens = +Z at rest, tilt axis = X, pan axis = Z, head pivot
// at z = 0.358. Per-instance attributes: aBase (pan, tilt at rest), aPhase, aColorMix, and the
// mounting basis aUp (world direction of the model's +Z) and aXAxis (of its +X);
// instanceMatrix holds only the mounting point.
export const BEAM_LENGTH = 30;
export const MODEL = { pivot: 0.358, lens: 0.13 };

export function createRoleUniforms({ scale = 2.3, spread = 1, opacity = 1 } = {}) {
    return {
        uTime: { value: 0 },
        uPhase: { value: 0 },           // movement position, accumulated from speed (never jumps)
        uSpeed: { value: 0.6 },
        uFan: { value: 1 },
        uTiltShift: { value: 0 },
        uTiltWave: { value: 0 },       // up-and-down swing of the wave (radians)
        uPhaseSpread: { value: 0.25 },
        uSweep: { value: 0.3 },
        uConverge: { value: 0 },
        uIntensity: { value: 1 },
        uHaze: { value: 0.5 },
        uTarget: { value: new THREE.Vector3(0, 4.5, -6.5) }, // the centre of the stage (where the drop focuses)
        uSideways: { value: 0 },        // 1 = floor fixtures thrown out toward the audience (the drop)
        uAimDown: { value: 0 },         // 1 = never above level, always out towards the audience (a stage's tune: the warehouse's aerials)
        uDown: { value: 0 },            // 1 = pointing straight down (washes, with the house lights)
        uBeat: { value: 0 },            // beat position, for beat-locked effects
        uAlternate: { value: 0 },       // odd/even beams swap on the beat
        uSparkle: { value: 0 },         // random beams flick on/off and change colour
        uColorA: { value: new THREE.Color('#19d9ff') },
        uColorB: { value: new THREE.Color('#ff3df2') },
        uScale: { value: scale },       // model size (the model is authored ~0.55 m tall)
        uSpread: { value: spread },     // beam width multiplier (washes are wide)
        uOpacity: { value: opacity },   // beam density (washes are soft)
        uMap: { value: null },          // the model's texture
        uMirrorSweep: { value: 0 },     // 1 = the right side sweeps the opposite way to the left (scissors)
        uSplit: { value: 0 },           // metres: the two colours' beams meet this far either side of the target
        uMeetSoft: { value: 0 },        // 0..1: in a focus, each beam fades out just before where it meets the others (headTune.meetSoft)
        uLength: { value: 1 },          // beam length (and width) multiplier
        uWipe: { value: 0 },            // 0..1: the beam wipe (beams on only in a band sweeping across the stage)
        uWipeMode: { value: 1 },        // 1 left to right, 2 right to left, 3 from both sides to the centre
        uWipeHalf: { value: 20 },       // half the width the group spans (metres, the stage's own frame)
        uWipeAxis: { value: 0 },        // 0 across the stage (x), 1 up (y), 2 front to back (z)
        uMulti: { value: 0 },           // 1 = the multi-colour focus: each beam one of uMultiColors, each colour its own point
        uMultiN: { value: 6 },          // how many colours
        uMultiGap: { value: 2.6 },      // metres between the colours' points, along a line across the stage
        uMultiColors: { value: Array.from({ length: 6 }, () => new THREE.Color()) },
        uWipeY: { value: new THREE.Vector2(0, 20) }, // the heights the group spans
        uWipeZ: { value: new THREE.Vector2(-20, 0) }, // the depths it spans
    };
}

export function createBeamGeometry() {
    // Narrow cone, apex at the origin pointing down -Y (rotated onto the aim in the shader)
    const geometry = new THREE.CylinderGeometry(0.1, 1.15, BEAM_LENGTH, 24, 1, true);
    geometry.translate(0, -BEAM_LENGTH / 2, 0);
    return geometry;
}

// Shared GLSL: aim, mounting and the pan/tilt solve
const RIG_GLSL = /* glsl */ `
    uniform float uTime;
    uniform float uPhase;
    uniform float uSpeed;
    uniform float uSweep;
    uniform float uMirrorSweep;
    uniform float uSplit;
    attribute float aColorMix;
    uniform float uFan;
    uniform float uTiltShift;
    uniform float uTiltWave;
    uniform float uPhaseSpread;
    uniform float uConverge;
    uniform vec3 uTarget;
    uniform float uSideways;
    uniform float uAimDown;
    uniform float uDown;
    uniform float uBeat;
    uniform float uAlternate;
    uniform float uSparkle;
    uniform float uWipe;
    uniform float uWipeMode;
    uniform float uWipeHalf;
    uniform float uMulti;
    uniform float uMultiN;
    uniform float uMultiGap;
    uniform float uWipeAxis;
    uniform vec2 uWipeY;
    uniform vec2 uWipeZ;
    attribute float aIndex;
    uniform float uScale;
    attribute vec2 aBase;
    attribute float aPhase;
    attribute vec3 aUp;
    attribute vec3 aXAxis;

    const float PIVOT = ${MODEL.pivot.toFixed(3)};
    const float LENS = ${MODEL.lens.toFixed(3)};

    // Where the beam should point (world space). The position comes from the cue (fan width,
    // tilt); movement is one coordinated effect: a pan sweep shared by the whole row, offset along
    // the row by phaseSpread (0 = unison, 1 = a wave). "phase" is the fixture's place in its row.
    // uTiltWave adds an up-and-down swing on the same cycle, a quarter turn behind the pan, so a
    // row with a phase spread rolls like a wave (each beam traces a smooth loop, no reversals).
    // The stage's own turn: the rig's group may be turned to face another way (the homepage's festival stages);
    // pan and tilt are in the stage's own frame, so a turned stage's beams turn with it (a lab stage: no turn)
    mat3 stageTurn() { return mat3(modelMatrix); }
    // where this beam meets the others in a focus: the target, or (two colours) its colour's point beside it
    vec3 meetPoint() {
        mat3 R = stageTurn();
        vec3 focusAt = uTarget + R * vec3((aColorMix - 0.5) * 2.0 * uSplit, 0.0, 0.0);
        // (the multi-colour focus: the beams of each colour meet on their own point, the points in a line across the stage)
        float slot = mod(aIndex, max(1.0, uMultiN));
        return focusAt + R * vec3((slot - (uMultiN - 1.0) * 0.5) * uMultiGap * uMulti, 0.0, 0.0);
    }
    vec3 aimDirection(vec3 from, vec2 base, float phase) {
        mat3 R = stageTurn();
        vec3 fromL = transpose(R) * (from - modelMatrix[3].xyz);
        float t = uPhase + phase * uPhaseSpread * 6.2832;
        float sideOf = fromL.x >= 0.0 ? 1.0 : -1.0;
        float pan = base.x * uFan + sin(t) * uSweep * mix(1.0, sideOf, uMirrorSweep);
        float tilt = base.y + uTiltShift + sin(t * 2.0) * uSweep * 0.12 + cos(t) * uTiltWave;
        vec3 sweepDir = R * normalize(vec3(sin(tilt) * sin(pan), -cos(tilt), sin(tilt) * cos(pan)));
        vec3 focusAt = meetPoint();
        vec3 dir = normalize(mix(sweepDir, normalize(focusAt - from), uConverge));
        // The drop: thrown up and out over the audience, splayed to this fixture's side
        float side = fromL.x >= 0.0 ? 1.0 : -1.0;
        dir = normalize(mix(dir, normalize(R * vec3(side * 0.45, 0.75, 1.0)), uSideways));
        // Straight down onto the stage (washes, when the house lights light the venue)
        dir = normalize(mix(dir, vec3(0.0, -1.0, 0.0), uDown));
        // (uAimDown: the beam never rises above level, so it never lights the ceiling or the roof, and always points out
        // over the audience, never back at the stage or the walls behind it)
        if (uAimDown > 0.5) {
            vec3 l = transpose(R) * dir;
            l.y = min(l.y, -0.12);
            l.z = max(l.z, 0.3);
            dir = R * normalize(l);
        }
        return dir;
    }

    // Per-fixture on/off: alternate swaps odd and even beams every beat; sparkle switches random
    // beams off every half beat. Both crossfade over a moment instead of snapping (hard switching
    // across the whole rig read as choppy at full energy)
    float fixtureHash(float idx, float slot, float salt) { return fract(sin(idx * 12.9898 + slot * 78.233 + salt) * 43758.5453); }
    float fixtureGate() {
        float f = fract(uBeat * 0.5 + mod(aIndex, 2.0) * 0.5);
        float altOn = smoothstep(0.42, 0.5, f) * (1.0 - smoothstep(0.92, 1.0, f));
        // (index -1: a row kept out of the odd/even cue, off while it plays: the desert's middle aerial truss)
        float g = aIndex < -0.5 ? 1.0 - uAlternate : mix(1.0, altOn, uAlternate);
        float slot = floor(uBeat * 2.0);
        float k = smoothstep(0.75, 1.0, fract(uBeat * 2.0));
        float sparkleOn = mix(step(0.4, fixtureHash(aIndex, slot, 1.7)), step(0.4, fixtureHash(aIndex, slot + 1.0, 1.7)), k);
        // the beam wipe: on in a band sweeping across the stage once a bar (each beam lights as the band passes,
        // like a CO2 chase), by where the fixture stands across the stage
        #ifdef MOUNT_FROM_POSITION
        vec3 mountW = (modelMatrix * vec4(position, 1.0)).xyz;
        #else
        vec3 mountW = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        #endif
        vec3 local = transpose(stageTurn()) * (mountW - modelMatrix[3].xyz);
        float xn = clamp(local.x / uWipeHalf, -1.0, 1.0);
        float across = uWipeMode < 1.5 ? 0.5 + 0.5 * xn : uWipeMode < 2.5 ? 0.5 - 0.5 * xn : 1.0 - abs(xn);
        // (up a ladder from the bottom; or from the front ladders to the back (mode 1) and back again (mode 2))
        float up = clamp((local.y - uWipeY.x) / max(0.1, uWipeY.y - uWipeY.x), 0.0, 1.0);
        float back = clamp((uWipeZ.y - local.z) / max(0.1, uWipeZ.y - uWipeZ.x), 0.0, 1.0);
        if (uWipeAxis > 1.5) across = uWipeMode < 1.5 ? back : 1.0 - back;
        else if (uWipeAxis > 0.5) across = up;
        float front = fract(uBeat / 4.0) * 1.4 - 0.2;
        float wipeOn = smoothstep(0.28, 0.06, abs(across - front));
        return g * mix(1.0, sparkleOn, uSparkle) * mix(1.0, wipeOn, uWipe);
    }
    // Colour isn't randomised (focus keeps one colour; colour changes fade smoothly, all together)
    float fixtureColorMix(float base) { return uMulti > 0.5 ? (mod(aIndex, max(1.0, uMultiN)) + 0.5) / max(1.0, uMultiN) + 2.0 : base; }
    float fixtureWhite() { return 0.0; }

    // Model (Z up) <-> world, through the fixture's mounting basis (standing, hanging or sideways)
    vec3 toWorld(vec3 p) { return stageTurn() * (p.x * aXAxis + p.y * cross(aUp, aXAxis) + p.z * aUp); }
    vec3 toModel(vec3 w) { vec3 l = transpose(stageTurn()) * w; return vec3(dot(l, aXAxis), dot(l, cross(aUp, aXAxis)), dot(l, aUp)); }
    vec3 rotX(vec3 p, float a) { float c = cos(a); float s = sin(a); return vec3(p.x, c * p.y - s * p.z, s * p.y + c * p.z); }
    vec3 rotZ(vec3 p, float a) { float c = cos(a); float s = sin(a); return vec3(c * p.x - s * p.y, s * p.x + c * p.y, p.z); }

    // Pan and tilt that turn the lens (+Z at rest) onto model-space direction d:
    // rotZ(pan) * rotX(tilt) * (0,0,1) = (sin t sin p, -sin t cos p, cos t)
    // (atan(0, 0) is undefined in GLSL: when the aim is along the pan axis any pan works, so use 0)
    vec2 panTilt(vec3 d) {
        float pan = length(d.xy) > 1e-4 ? atan(d.x, -d.y) : 0.0;
        return vec2(pan, acos(clamp(d.z, -1.0, 1.0)));
    }

    // normalize() of a zero vector is NaN (some model normals are degenerate); NaN pixels get
    // smeared across the screen by bloom as flicker, so every normalize of model data goes through this
    vec3 safeNormalize(vec3 v) { float l = length(v); return l > 1e-6 ? v / l : vec3(0.0, 0.0, 1.0); }

    struct Rig { vec3 mountW; vec3 pivotW; vec3 dirW; vec2 pt; vec3 lensW; };

    Rig solveRig() {
        Rig r;
        #ifdef MOUNT_FROM_POSITION
        r.mountW = (modelMatrix * vec4(position, 1.0)).xyz;   // points can't be instanced
        #else
        r.mountW = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        #endif
        r.pivotW = r.mountW + toWorld(vec3(0.0, 0.0, PIVOT * uScale));
        r.dirW = aimDirection(r.pivotW, aBase, aPhase);
        r.pt = panTilt(toModel(r.dirW));
        r.lensW = r.pivotW + r.dirW * LENS * uScale;
        return r;
    }

    // Rotating vector from (a) onto (b) (Rodrigues), for the beam cone
    vec3 rotateFromTo(vec3 v, vec3 a, vec3 b) {
        vec3 axis = cross(a, b);
        float s = length(axis);
        float c = dot(a, b);
        if (s < 1e-5) return c > 0.0 ? v : vec3(v.x, -v.y, -v.z);
        vec3 k = axis / s;
        return v * c + cross(k, v) * s + k * dot(k, v) * (1.0 - c);
    }
`;

/**
 * One part of the fixture model ('base' | 'yoke' | 'head'), textured, with stage-style shading:
 * a dim front fill, a coloured edge light from the rig, and (head only) a lens that glows white
 * when the beam points at the camera and is dim tinted glass otherwise.
 */
export function createPartMaterial(uniforms, part) {
    const transform = {
        base: 'vec3 q = position; vec3 qn = normal;',
        yoke: 'vec3 q = rotZ(position, r.pt.x); vec3 qn = rotZ(normal, r.pt.x);',
        head: 'vec3 q = rotZ(rotX(position, r.pt.y) + vec3(0.0, 0.0, PIVOT), r.pt.x); vec3 qn = rotZ(rotX(normal, r.pt.y), r.pt.x);',
    }[part];
    return new THREE.ShaderMaterial({
        uniforms,
        defines: { IS_HEAD: part === 'head' ? 1 : 0 },
        vertexShader: /* glsl */ `
            ${RIG_GLSL}
            varying vec2 vUv;
            varying vec3 vNormalW;
            varying vec3 vViewDir;
            varying float vColorMix;
            varying float vFacing;
            varying float vLens;
            varying float vGate;

            void main() {
                Rig r = solveRig();
                vGate = fixtureGate();
                ${transform}
                vec3 world = r.mountW + toWorld(q * uScale);
                vNormalW = safeNormalize(toWorld(qn));
                vViewDir = normalize(cameraPosition - world);
                vUv = uv;
                vColorMix = fixtureColorMix(aColorMix);
                vFacing = max(0.0, dot(r.dirW, normalize(cameraPosition - r.lensW)));
                // The lens: the round glass on the front (+Z) of the head
                vLens = IS_HEAD == 1 ? step(0.1, position.z) * step(length(position.xy), 0.095) : 0.0;
                gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
            }
        `,
        fragmentShader: /* glsl */ `
            uniform sampler2D uMap;
            uniform vec3 uColorA;
            uniform vec3 uColorB;
            uniform vec3 uMultiColors[6];
            uniform float uMultiN;
            vec3 tintOf(float m) {
                if (m < 1.5) return mix(uColorA, uColorB, m);
                float k = floor((m - 2.0) * uMultiN);
                if (k < 0.5) return uMultiColors[0];
                if (k < 1.5) return uMultiColors[1];
                if (k < 2.5) return uMultiColors[2];
                if (k < 3.5) return uMultiColors[3];
                if (k < 4.5) return uMultiColors[4];
                return uMultiColors[5];
            }
            uniform float uIntensity;
            varying vec2 vUv;
            varying vec3 vNormalW;
            varying vec3 vViewDir;
            varying float vColorMix;
            varying float vFacing;
            varying float vLens;
            varying float vGate;

            vec3 safeNormalize(vec3 v) { float l = length(v); return l > 1e-6 ? v / l : vec3(0.0, 0.0, 1.0); }

            void main() {
                vec3 albedo = texture2D(uMap, vUv).rgb;
                vec3 n = safeNormalize(vNormalW);
                vec3 tint = tintOf(vColorMix);
                float level = min(uIntensity, 1.5);
                float fill = 0.12 + 0.5 * max(0.0, dot(n, normalize(vec3(0.15, 0.35, 1.0))));   // from front of house
                float edge = pow(clamp(1.0 - dot(n, vViewDir), 0.0, 1.0), 3.0);                // rim from the rig
                float under = max(0.0, -n.y);                                                  // bounce from below
                vec3 body = albedo * fill * 0.55 + tint * (edge * 0.35 + under * 0.12) * level;
                // (more shape: a sharp highlight from the rig's light on the curved metal)
                vec3 hl = reflect(-vViewDir, n);
                float spec = pow(max(0.0, dot(hl, normalize(vec3(-0.3, 0.8, 0.5)))), 28.0);
                body += mix(vec3(0.5), tint, 0.6) * spec * (0.12 + 0.3 * level);
                float flare = pow(clamp(vFacing, 0.0, 1.0), 10.0);
                // the lens: glowing in the beam's colour whenever the fixture is on (from any side, as a real lens
                // glows), white-hot when it looks straight at the camera
                float on = level * vGate;
                vec3 lens = mix(tint * (0.18 + 0.85 * on) + albedo * 0.12, mix(tint, vec3(1.0), 0.6) * 1.5, flare) * level;
                gl_FragColor = vec4(mix(body, lens * vGate, vLens), 1.0);
            }
        `,
        toneMapped: false,
    });
}

/** The beam: an additive cone from the lens along the aim, white-hot at the lens. */
export function createBeamMaterial(uniforms) {
    return new THREE.ShaderMaterial({
        uniforms,
        vertexShader: /* glsl */ `
            ${RIG_GLSL}
            uniform float uSpread;
            uniform float uLength;
            varying float vAlong;
            varying float vColorMix;
            varying vec3 vNormalV;
            varying vec3 vViewDir;
            varying vec3 vWorld;
            varying float vGate;
            varying float vWhite;
            varying vec3 vMeet;
            varying float vMeetDist;

            void main() {
                Rig r = solveRig();
                vGate = fixtureGate();
                vWhite = fixtureWhite();
                vec3 down = vec3(0.0, -1.0, 0.0);
                vec3 local = position * vec3(uSpread * uLength, uLength, uSpread * uLength);
                vec3 world = r.lensW + rotateFromTo(local, down, r.dirW);
                vec3 n = rotateFromTo(normal, down, r.dirW);
                vec4 mv = viewMatrix * vec4(world, 1.0);
                gl_Position = projectionMatrix * mv;
                vAlong = uv.y; // 1 at the lens, 0 at the far end
                vColorMix = fixtureColorMix(aColorMix);
                vNormalV = normalize(mat3(viewMatrix) * n);
                vViewDir = normalize(-mv.xyz);
                vWorld = world;
                vMeet = meetPoint();
                vMeetDist = max(1.0, length(vMeet - r.lensW));
            }
        `,
        fragmentShader: /* glsl */ `
            uniform vec3 uColorA;
            uniform vec3 uColorB;
            uniform vec3 uMultiColors[6];
            uniform float uMultiN;
            vec3 tintOf(float m) {
                if (m < 1.5) return mix(uColorA, uColorB, m);
                float k = floor((m - 2.0) * uMultiN);
                if (k < 0.5) return uMultiColors[0];
                if (k < 1.5) return uMultiColors[1];
                if (k < 2.5) return uMultiColors[2];
                if (k < 3.5) return uMultiColors[3];
                if (k < 4.5) return uMultiColors[4];
                return uMultiColors[5];
            }
            uniform float uIntensity;
            uniform float uHaze;
            uniform float uTime;
            uniform float uOpacity;
            uniform float uMeetSoft;
            uniform float uConverge;
            varying float vAlong;
            varying float vColorMix;
            varying vec3 vNormalV;
            varying vec3 vViewDir;
            varying vec3 vWorld;
            varying float vGate;
            varying float vWhite;
            varying vec3 vMeet;
            varying float vMeetDist;

            float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
            float noise(vec3 p) {
                vec3 i = floor(p);
                vec3 f = fract(p);
                f = f * f * (3.0 - 2.0 * f);
                return mix(
                    mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
                    mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
                    f.z);
            }

            void main() {
                float facing = clamp(abs(dot(normalize(vNormalV), normalize(vViewDir))), 0.0, 1.0);
                float core = pow(facing, 1.8);   // a fuller, denser cross-section
                float fade = pow(clamp(vAlong, 0.0, 1.0), 1.5);
                vec3 drift = vec3(0.0, uTime * 0.25, uTime * 0.12);
                float smoke = noise(vWorld * 0.22 + drift) * 0.65 + noise(vWorld * 0.9 + drift * 1.7) * 0.35;
                // (big, slow-rolling pockets of haze: a beam runs through thicker and thinner smoke along its length,
                // as in a real show, instead of glowing evenly end to end)
                float pocket = noise(vWorld * 0.045 + drift * 0.35);
                float haze = mix(1.0, (0.2 + smoke * 1.6) * (0.4 + pocket * 1.2), uHaze);
                float near = smoothstep(3.0, 16.0, length(cameraPosition - vWorld));
                // (uMeetSoft, a focus on the desert and the warehouse: each beam fades out over the last few metres before
                // the point where it meets the others, and loses its white core there, so the beams still meet but don't
                // stack up into one white blob where they cross)
                // (over the last half of the way there, as a share of the beam's own way: the wide beams overlap far from the point)
                float meet = 1.0 - uMeetSoft * uConverge * (1.0 - smoothstep(0.08, 0.55, length(vWorld - vMeet) / vMeetDist));
                float a = core * fade * haze * uIntensity * 0.75 * uOpacity * mix(0.25, 1.0, near) * mix(0.04, 1.0, meet);
                // (a white-hot centre line when the beam is bright, its colour kept at the edges)
                float hot = pow(facing, 7.0) * 0.42 * clamp(uIntensity - 0.4, 0.0, 1.0) * meet;
                vec3 color = mix(tintOf(vColorMix), vec3(1.0), max(max(pow(clamp(vAlong, 0.0, 1.0), 8.0) * 0.55 * core, hot), vWhite));
                gl_FragColor = vec4(color, a * vGate);
            }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        toneMapped: false,
    });
}

/** Lens flare: a small white-hot point that only blooms while the beam points at the camera. */
export function createGlowMaterial(uniforms) {
    return new THREE.ShaderMaterial({
        uniforms: { ...uniforms, uSize: { value: 180 } },
        defines: { MOUNT_FROM_POSITION: 1 },
        vertexShader: /* glsl */ `
            ${RIG_GLSL}
            uniform float uSize;
            varying float vColorMix;
            varying float vFlare;
            varying float vGate;
            void main() {
                Rig r = solveRig();
                vGate = fixtureGate();
                vFlare = pow(clamp(dot(r.dirW, normalize(cameraPosition - r.lensW)), 0.0, 1.0), 10.0);
                vec4 mv = viewMatrix * vec4(r.lensW + r.dirW * 0.05, 1.0);
                gl_Position = projectionMatrix * mv;
                gl_PointSize = uSize * (0.04 + vFlare) / max(1.0, -mv.z);
                vColorMix = fixtureColorMix(aColorMix);
            }
        `,
        fragmentShader: /* glsl */ `
            uniform vec3 uColorA;
            uniform vec3 uColorB;
            uniform vec3 uMultiColors[6];
            uniform float uMultiN;
            vec3 tintOf(float m) {
                if (m < 1.5) return mix(uColorA, uColorB, m);
                float k = floor((m - 2.0) * uMultiN);
                if (k < 0.5) return uMultiColors[0];
                if (k < 1.5) return uMultiColors[1];
                if (k < 2.5) return uMultiColors[2];
                if (k < 3.5) return uMultiColors[3];
                if (k < 4.5) return uMultiColors[4];
                return uMultiColors[5];
            }
            uniform float uIntensity;
            varying float vColorMix;
            varying float vFlare;
            varying float vGate;
            void main() {
                float d = length(gl_PointCoord - 0.5) * 2.0;
                float halo = pow(max(0.0, 1.0 - d), 4.0) * 0.6;
                float hot = smoothstep(0.18, 0.0, d);
                // a starburst when the lens looks straight at the camera: six thin rays, as a camera lens sees a
                // bright light (only on the brightest, nearly head-on: vFlare is high only then)
                vec2 pc = gl_PointCoord - 0.5;
                float ang = atan(pc.y, pc.x) + 0.3;
                float rays = pow(abs(cos(ang * 3.0)), 60.0) * pow(max(0.0, 1.0 - d), 1.6) * smoothstep(0.35, 0.8, vFlare);
                vec3 col = mix(tintOf(vColorMix), vec3(1.0), max(hot, rays * 0.7));
                gl_FragColor = vec4(col, (halo + hot + rays * 0.9) * min(uIntensity, 1.2) * vFlare * 0.8 * vGate);
            }
        `,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
    });
}
