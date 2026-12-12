// The pure parts of the stronger-machine finish (HighPost.jsx): its settings, how strong the blur and the god rays
// are, and the colour fix for the stage's own shaders. Kept apart from the component so they can be tested.

import { DECK_HEIGHT } from './trussGeometry';

// how far the blur reaches: none from FAR metres out, all of BOKEH at NEAR metres; RANGE: the sharp depth round the
// performer (lighter than the first preview)
export const BLUR = { far: 30, near: 18, bokeh: 1.1, range: 5 };
// where the performer stands (the DJ's booth; the band stands round the same spot)
export const PERFORMER = [0, DECK_HEIGHT + 1.5, -5.6];
// the shafts: SAMPLES steps towards the wall's centre, each DECAY of the one before, over LENGTH of the way there;
// only light brighter than THRESHOLD inside the wall's outline on screen casts them; STRENGTH: how much is added
export const RAYS = { samples: 40, decay: 0.95, length: 0.55, threshold: 0.55, strength: 0.35 };

/** How much blur the camera gets now: by its distance to the performer, only for the show's own camera. */
export function blurFor(distance, { song = false, site = null, view = 'show' } = {}) {
    if (!song || site || (view && view !== 'show')) return 0;
    const k = (BLUR.far - distance) / (BLUR.far - BLUR.near);
    return Math.min(1, Math.max(0, k)) * BLUR.bokeh;
}

/** How bright the wall's shafts are (0..1), from the look as the wall itself is lit. */
export function raysFor(look) {
    if (!look) return 0;
    const level = (look.master ?? 1) * (0.35 + 0.5 * Math.min(look.intensity ?? 1, 1.4));
    return Math.min(1, Math.max(0, level));
}

// The stage's own shaders write their colours ready for the screen. Inside the composer they are drawn into a
// buffer that is taken as linear and converted for the screen at the end, which lifted their blacks (a grey floor, a
// lilac sky). Each such shader gets one more line: its colour turned linear, then into what the output expects. On
// the screen that is no change at all; inside the composer it gives the linear colour the end conversion expects.
const TO_OUTPUT = '\n    gl_FragColor = linearToOutputTexel(sRGBTransferEOTF(gl_FragColor));\n}';
/** Fix a shader material once (not one that does its own colour conversion, nor a raw one). */
export function patchShader(material) {
    if (!material?.isShaderMaterial || material.isRawShaderMaterial || material.userData.toOutput) return false;
    material.userData.toOutput = true;
    const src = material.fragmentShader ?? '';
    if (/colorspace_fragment|linearToOutputTexel/.test(src)) return false;
    const end = src.lastIndexOf('}');
    if (end < 0) return false;
    material.fragmentShader = src.slice(0, end) + TO_OUTPUT + src.slice(end + 1);
    material.needsUpdate = true;
    return true;
}
