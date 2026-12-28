import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { slownessOf, prepareSongShow, sampleSongShow } from '@/lib/show/timeline';

const beatsAt = (bpm, n = 64) => Array.from({ length: n }, (_, i) => (i * 60) / bpm);

describe('how slow a song feels (the crowd sways instead of jumping)', () => {
    it('is 1 for slow songs, 0 for fast ones, in between around 104 BPM', () => {
        expect(slownessOf(beatsAt(70))).toBe(1);
        expect(slownessOf(beatsAt(96))).toBe(1);
        expect(slownessOf(beatsAt(104))).toBeCloseTo(0.5, 1);
        expect(slownessOf(beatsAt(112))).toBe(0);
        expect(slownessOf(beatsAt(130))).toBe(0);
    });
    it('copes with few beats, and one missed beat does not change it (the middle gap is used)', () => {
        expect(slownessOf([])).toBe(0);
        expect(slownessOf(undefined)).toBe(0);
        const b = beatsAt(80);
        b.splice(20, 1);
        expect(slownessOf(b)).toBe(1);
    });
    it('reaches the look the crowd reads, for the demo songs: the slow ones sway, the fast ones do not', () => {
        const slow = ['band4band', 'yellow', 'karan-aujla-mxrci-ashke', 'closer'];
        const fast = ['goosebumps', 'love-dose', 'a-sky-full-of-stars', 'smack-that'];
        for (const slug of [...slow, ...fast]) {
            const json = JSON.parse(fs.readFileSync(`public/shows/${slug}.show.json`, 'utf8'));
            const { look } = sampleSongShow(prepareSongShow(json), 30);
            if (slow.includes(slug)) expect(look.slow, slug).toBeGreaterThan(0.4);
            else expect(look.slow, slug).toBe(0);
        }
    });
});
