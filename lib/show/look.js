// A "look" is everything the rig shows at one moment. The scroll show, the song show and the
// lighting desk all produce looks; the 3D rig eases toward whichever one is in charge.
// No imports, so the Node scripts, the tests and the browser all share this file.

export const DEFAULT_LOOK = {
    master: 1,          // 0 = blackout
    intensity: 0.9,     // beam brightness
    beams: 1,           // aerial beams (top truss fan, mid trusses)
    sides: 1,           // side towers
    floor: 1,           // floor up-lights
    wash: 0.8,          // stage washes (front truss)
    pixel: 1,           // LED pixel bars along the trusses (level)
    pixelColor: 0.5,    // LED bars: 0 = only colour A, 1 = only colour B, 0.5 = both at once (in bands)
    pixelChase: 1,      // LED bars: 0 = steady, 1 = a chase running along them
    pixelSparkle: 0,    // LED bars: random pixels flashing
    pixelAlt: 0,        // LED bars: alternate trusses in the two colours
    washColor: '#3b5bff',
    washSweep: 0.15,    // how much the washes follow the movement (1 in the washes solo)
    washDown: 0,        // 1 = washes point straight down onto the stage (venue lit by the house lights)
    sweep: 0.45,        // how far beams swing (0 = hold the position)
    speed: 1.2,         // how fast they move
    fan: 1,             // position: how wide each row fans out (0.5 tight, 1.3 wide)
    tiltShift: 0,       // position: lift (+) or drop (-) every beam, radians
    phaseSpread: 0.25,  // movement: 0 = every head in unison, 1 = a wave across the row
    tiltWave: 0,        // movement: up-and-down swing (radians); with a phase spread the row rolls like a wave
    converge: 0,        // 1 = every beam aims at one point (the drop)
    haze: 0.5,          // smoke grain inside the beams
    colorA: '#19d9ff',
    colorB: '#ff3df2',
    laser: 0,           // laser level
    laserColor: '#39ff14',
    blinder: 0,         // audience blinders (warm white)
    strobe: 0,          // strobes (0..1)
    strobeColor: '#fff8ee', // what the strobes flash (white; a song can make them yellow)
    strobeSteady: 0,    // strobes glowing steadily as work lights (venue lit by the house lights)
    strobeRandom: 0,    // random strobes lighting up as coloured boxes (share lit at a time, 0 = off)
    strobeRandomRate: 2, // how many times a second the random strobes change
    dropFx: 0,          // the drop: beams focus on the stage centre, floor fixtures swing sideways
    laserChase: 0,      // lasers switch on and off in sequence across the fan
    laserAmount: 1,     // share of each laser fan that's lit (0.1 = the centre one or two)
    fanBreathe: 0,      // festival stages: 1 = the aerial and floor rows open out and close in on the beat
    circle: 0,          // festival stages: 1 = every beam traces a circle, the rig rolling round like a ring
    circleSize: 0.35,   // ...the circle's radius (radians)
    laserMax: 1,        // the most of each fan any look may light, breathing included (the peaks: PEAK_LASERS)
    laserSpread: 1,     // how wide the laser fans open (1.8 in peaks)
    laserFloor: 1,      // the floor laser projectors (on/off)
    laserTower: 1,      // the side-tower laser projectors (on/off)
    laserSeq: 1,        // 1 = projectors switch on one by one, left to right; 0 = all at once (a slam)
    laserTilt: 0,       // lifts (+) or lowers (-) where the laser sheets scan; -0.3 sweeps down into the crowd
    laserBounce: 0,     // 0..1: the laser sheets lift on one beat and drop on the next (the mainstage's laser bounce)
    laserCount: 0,      // 0 = beams per projector follow laserAmount; 1 = the fans breathe: the count steps one beam
                        // at a time (twice a beat) down to a few and back up to the full fan
    sideScreenBeams: 1, // festival desert stage: the moving heads under the side screens (0 = off, e.g. the riser into a peak)
    sidesMirror: 0,     // side towers: 1 = the right tower sweeps the opposite way, so both move as mirror images (festival stages)
    sidesAim: 0,        // side towers: 0 = crossing (left beams go right), -1 = straight at the audience, -2 = flared outside, +0.6 = further across
    focusSplit: 0,      // a focus in two colours: they meet this far (metres) either side of the centre, side by side
    focusFloor: 0,      // where converging beams meet: 0 = mid-air over the stage, 1 = the stage floor's centre
    alternate: 0,       // odd and even beams swap on the beat
    sparkle: 0,         // random beams flick on and off every half beat
    energyFollow: 0,    // brightness follows the song's loudness (song shows)
    house: 0,           // venue house lights (warm)
    stars: 0.2,         // sparkle density on the LED screens
    pulse: 0,           // beat pulse, set per frame by the song show
    pulseAmount: 0.4,   // how hard each beat hits in this cue
};

const NUMERIC = Object.keys(DEFAULT_LOOK).filter((k) => typeof DEFAULT_LOOK[k] === 'number');
const COLORS = Object.keys(DEFAULT_LOOK).filter((k) => typeof DEFAULT_LOOK[k] === 'string');

const clamp01 = (x) => Math.min(1, Math.max(0, x));
export const smoothstep = (x) => {
    const t = clamp01(x);
    return t * t * (3 - 2 * t);
};

function parseHex(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Blend two '#rrggbb' colours. */
export function mixHex(a, b, t) {
    if (a === b || t <= 0) return a;
    if (t >= 1) return b;
    const ca = parseHex(a);
    const cb = parseHex(b);
    const c = ca.map((v, i) => Math.round(v + (cb[i] - v) * t));
    return `#${((1 << 24) | (c[0] << 16) | (c[1] << 8) | c[2]).toString(16).slice(1)}`;
}

/** Blend two complete looks; t = 0 gives a, t = 1 gives b. */
export function mixLooks(a, b, t) {
    const out = { ...b };
    for (const k of NUMERIC) out[k] = a[k] + (b[k] - a[k]) * t;
    for (const k of COLORS) out[k] = mixHex(a[k], b[k], t);
    return out;
}

// The house lights' colour (warm tungsten): the lamps, and the rig when the venue is lit
export const HOUSE_COLOR = '#ffb347';

// The venue lit up, like a real venue before or after a show: washes full in the house colour,
// washes pointing straight down onto the stage, strobes glowing steadily in it, every moving head,
// beam and laser off, nothing moving.
const VENUE_LIT = {
    wash: 1, washColor: HOUSE_COLOR, washSweep: 0, washDown: 1,
    beams: 0, sides: 0, floor: 0, pixel: 0, laser: 0, blinder: 0, strobe: 0, dropFx: 0, laserChase: 0,
    strobeSteady: 1, strobeRandom: 0, strobeColor: HOUSE_COLOR, colorA: HOUSE_COLOR, colorB: HOUSE_COLOR,
    sweep: 0, converge: 0, alternate: 0, sparkle: 0, pulseAmount: 0,
};

/** Blend a look toward the venue-lit look by k (0..1, usually the house-light level). */
export function venueLit(look, k) {
    if (!(k > 0.001)) return look;
    return mixLooks(look, { ...look, ...VENUE_LIT }, Math.min(1, k));
}

/**
 * How thick the haze is at this point of a song, as a factor on its level: clear-ish at the start, thick by the
 * peaks (the haze machines run all show long), from the song's own build (look.crowd, 0..1 section by section).
 * Without a song, or a song without that build, 1: unchanged.
 */
export function hazeBuild(look) {
    if (look?.beatPos === undefined || look.crowd === undefined) return 1;
    return 0.55 + 0.6 * Math.min(1, Math.max(0, look.crowd));
}
