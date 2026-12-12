import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { prepareSongShow, sampleSongShow } from '@/lib/show/timeline';
import { beatFlash, inScreenStrobe } from '@/lib/show/screenStrobe';
import { roomFlash } from '@/components/home/stage/flash';
import { MAINSTAGE_VISUALS, visualFor } from '@/components/home/stage/festival/mainstageVisuals';

const DIR = path.join(process.cwd(), 'public/shows');
const SHOWS = fs.readdirSync(DIR).filter((f) => f.endsWith('.show.json'))
    .map((f) => prepareSongShow(JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'))));
const STEP = 0.05;

describe('the screen strobe and the strobe lights, flash for flash', () => {
    it('fires in every demo song, and the strobe lights fire with it every time', () => {
        for (const show of SHOWS) {
            let frames = 0;
            for (let t = 0; t < show.duration; t += STEP) {
                const { look } = sampleSongShow(show, t);
                const screens = MAINSTAGE_VISUALS[visualFor(look, 'mainstage').index] === 'screenstrobe';
                expect(look.strobeBeat === 1).toBe(screens);
                if (!screens) continue;
                frames++;
                expect(look.strobe).toBe(0); // the fast strobe is off: only the beat flashes
            }
            expect(frames * STEP, show.title).toBeGreaterThan(1);
        }
    });
    it('flashes the strobe lights once a beat, in step with the screens (never faster)', () => {
        const look = { strobe: 0, strobeBeat: 1, master: 1 };
        const level = (beatPos) => roomFlash({ ...look, beatPos }, 0).strobe;
        // full on each beat, nearly dark before the next
        expect(level(30)).toBeGreaterThan(level(30.5) * 20);
        expect(level(31)).toBeCloseTo(level(30));
        // one rise per beat: sampled finely, the level only goes up at the whole beats
        let rises = 0;
        for (let b = 30.01; b < 32; b += 0.01) if (level(b) > level(b - 0.01) + 1e-6) rises++;
        expect(rises).toBeLessThanOrEqual(2);
        expect(beatFlash(undefined)).toBe(0);
    });
    it('is never on a drop, outside a peak or without a song', () => {
        expect(inScreenStrobe({ crowd: 1, beatPos: 30 })).toBe(true);
        expect(inScreenStrobe({ crowd: 1, beatPos: 30, dropFx: 1 })).toBe(false);
        expect(inScreenStrobe({ crowd: 0.5, beatPos: 30 })).toBe(false);
        expect(inScreenStrobe({ crowd: 1 })).toBe(false);
        expect(inScreenStrobe({ crowd: 1, beatPos: 29.5 })).toBe(false);
    });
    it('leaves the fast strobe alone everywhere else', () => {
        const fast = { strobe: 1, master: 1 };
        const on = [0, 0.01, 0.02].map((t) => roomFlash(fast, t).strobe);
        const off = roomFlash(fast, 0.05).strobe;
        expect(Math.max(...on)).toBeGreaterThan(0);
        expect(off).toBe(0);
    });
});
