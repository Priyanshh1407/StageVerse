import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BLUR, RAYS, blurFor, patchShader, raysFor } from '@/components/home/stage/highFinish';
import { highCapable, highQuality } from '@/components/home/stage/useQualityTier';
import { highWanted, setHighWanted } from '@/lib/show/highSetting';

const SONG = { song: true, site: null, view: 'show' };

describe('the background blur', () => {
    it('is off far from the stage and full close in', () => {
        expect(blurFor(BLUR.far + 5, SONG)).toBe(0);
        expect(blurFor(BLUR.far, SONG)).toBe(0);
        expect(blurFor(BLUR.near, SONG)).toBeCloseTo(BLUR.bokeh);
        expect(blurFor(BLUR.near - 10, SONG)).toBeCloseTo(BLUR.bokeh);
    });
    it('grows smoothly in between', () => {
        const mid = blurFor((BLUR.far + BLUR.near) / 2, SONG);
        expect(mid).toBeGreaterThan(0);
        expect(mid).toBeLessThan(BLUR.bokeh);
    });
    it('is lighter than the first preview (bokeh at most 1.1)', () => {
        expect(BLUR.bokeh).toBeLessThanOrEqual(1.1);
    });
    it('only blurs the show camera during a song on this stage', () => {
        expect(blurFor(BLUR.near, { ...SONG, song: false })).toBe(0);
        expect(blurFor(BLUR.near, { ...SONG, site: 'desert' })).toBe(0);
        expect(blurFor(BLUR.near, { ...SONG, view: 'walk' })).toBe(0);
        expect(blurFor(BLUR.near, { ...SONG, view: 'artist' })).toBe(0);
    });
});

describe('the god rays', () => {
    it('are off without a look and follow the wall master', () => {
        expect(raysFor(null)).toBe(0);
        expect(raysFor({ master: 0, intensity: 1 })).toBe(0);
        expect(raysFor({ master: 1, intensity: 1.2 })).toBeGreaterThan(raysFor({ master: 1, intensity: 0.2 }));
    });
    it('stay between 0 and 1', () => {
        expect(raysFor({ master: 5, intensity: 9 })).toBeLessThanOrEqual(1);
        expect(raysFor({ master: -1, intensity: 1 })).toBe(0);
    });
    it('are kept subtle', () => {
        expect(RAYS.strength).toBeLessThanOrEqual(0.5);
    });
});

describe('the colour fix for the composer', () => {
    it('adds the conversion once to a stage shader', () => {
        const m = new THREE.ShaderMaterial({ fragmentShader: 'void main() {\n    gl_FragColor = vec4(1.0);\n}' });
        expect(patchShader(m)).toBe(true);
        expect(m.fragmentShader).toMatch(/linearToOutputTexel\(sRGBTransferEOTF\(gl_FragColor\)\);\n}$/);
        const once = m.fragmentShader;
        expect(patchShader(m)).toBe(false);
        expect(m.fragmentShader).toBe(once);
    });
    it('leaves shaders that convert their own colour, raw shaders and built-in materials alone', () => {
        const own = new THREE.ShaderMaterial({ fragmentShader: 'void main() {\n    gl_FragColor = vec4(1.0);\n    #include <colorspace_fragment>\n}' });
        const raw = new THREE.RawShaderMaterial({ fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }' });
        const basic = new THREE.MeshBasicMaterial();
        const before = own.fragmentShader;
        expect(patchShader(own)).toBe(false);
        expect(own.fragmentShader).toBe(before);
        expect(patchShader(raw)).toBe(false);
        expect(patchShader(basic)).toBe(false);
    });
});

describe('when the finish runs', () => {
    it('runs on the top tier with Effects: Full, unless turned off on the desk', () => {
        expect(highCapable(2)).toBe(true);
        expect(highCapable(1)).toBe(false);
        expect(highQuality(2, true)).toBe(true);
        expect(highQuality(2, false)).toBe(false);
        expect(highQuality(2, true, false)).toBe(false);
        expect(highQuality(1, true, true)).toBe(false);
    });
    it('is on by default and the desk switch turns it off and on', () => {
        expect(highWanted()).toBe(true);
        setHighWanted(false);
        expect(highWanted()).toBe(false);
        setHighWanted(true);
        expect(highWanted()).toBe(true);
    });
});
