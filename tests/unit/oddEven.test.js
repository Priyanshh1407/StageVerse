import { describe, expect, it } from 'vitest';
import { STAGES } from '@/lib/show/stages';
import { rigHeads } from '@/lib/show/stages/rig';

const parity = (f) => (f.beatIndex < 0 ? null : f.beatIndex % 2);
const key = (f, ...k) => k.map((i) => Math.round(f.position[i] * 2) / 2).join('/');

describe('odd and even on every stage', () => {
    for (const [name, stage] of Object.entries(STAGES)) {
        for (const count of [Infinity, 60, 36]) {
            const rig = rigHeads(stage, count);
            it(`${name} (${count} heads): every row of beams alternates left to right`, () => {
                const rows = new Map();
                for (const f of rig.filter((f) => f.role === 'aerial' || f.role === 'floor')) rows.set(`${f.role}/${key(f, 1, 2)}`, [...(rows.get(`${f.role}/${key(f, 1, 2)}`) ?? []), f]);
                for (const row of rows.values()) {
                    const p = row.sort((a, b) => a.position[0] - b.position[0]).map(parity);
                    if (p.includes(null)) { expect(new Set(p)).toEqual(new Set([null])); continue; } // a row kept out
                    for (let i = 1; i < p.length; i++) expect(p[i]).not.toBe(p[i - 1]);
                }
            });
            it(`${name} (${count} heads): the side towers alternate up each tower and between neighbours, both halves on`, () => {
                const sides = rig.filter((f) => f.role === 'sides');
                const towers = new Map();
                for (const f of sides) { const k = `${Math.round(f.position[0] * 10) / 10}/${key(f, 2)}`; towers.set(k, [...(towers.get(k) ?? []), f]); }
                for (const t of towers.values()) {
                    const p = t.sort((a, b) => a.position[1] - b.position[1]).map(parity);
                    for (let i = 1; i < p.length; i++) expect(p[i]).not.toBe(p[i - 1]);
                    // the colour follows the same count
                    for (const f of t) expect(f.colorMix).toBe(f.beatIndex % 2);
                }
                // each side has both odd and even lights whenever it has more than one (never a whole side one number)
                for (const side of [-1, 1]) {
                    const half = sides.filter((f) => Math.sign(f.position[0] || 1) === side);
                    if (half.length > 1) expect(new Set(half.map(parity)).size).toBe(2);
                }
            });
        }
    }
    it('the desert: all three aerial trusses play odd/even, each beam the opposite of its neighbours in front and behind', () => {
        const rig = rigHeads(STAGES.desert, Infinity).filter((f) => f.role === 'aerial');
        const row = (z) => rig.filter((f) => Math.abs(f.position[2] - z) < 0.3);
        const at = (z) => new Map(row(z).map((f) => [f.position[0].toFixed(1), parity(f)]));
        const [front, middle, back] = [at(-6.5), at(-12), at(-17.5)];
        expect(rig.every((f) => f.beatIndex >= 0)).toBe(true);
        expect(middle.size).toBe(10);
        // front and middle stand at the same spots: opposite at every one of them
        for (const [x, p] of front) expect(middle.get(x)).toBe(1 - p);
        // the back truss is the middle's opposite wherever they share a spot, apart from the outermost beam (the back
        // has two more a side, so the rows can't also alternate along themselves and match there)
        for (const [x, p] of back) if (middle.has(x) && Math.abs(parseFloat(x)) < 19) expect(middle.get(x)).toBe(1 - p);
    });
});

describe('the desert: the rectangle chaser in every song, the aerials kept steady', () => {
    it('plays the rectangle chaser and the rectangle effects while the bars are lit, in every demo song', async () => {
        const fs = await import('node:fs');
        const path = await import('node:path');
        const { prepareSongShow, sampleSongShow } = await import('@/lib/show/timeline');
        const { withOwn } = await import('@/lib/show/stages/mainstageCues');
        const { festivalColours } = await import('@/lib/show/stages/palettes');
        const { driveLedShow, ledShowUniforms } = await import('@/components/home/stage/festival/ledShow');
        const DIR = path.join(process.cwd(), 'public/shows');
        const stage = STAGES.desert;
        for (const f of fs.readdirSync(DIR).filter((n) => n.endsWith('.show.json'))) {
            const base = prepareSongShow(JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')));
            const show = { ...base, sheet: festivalColours(base.sheet, Math.round(base.duration)) };
            const plan = stage.cuePlan?.(show.sheet.cues);
            const u = ledShowUniforms();
            const lit = { 5: 0, 6: 0 };
            for (let t = 0; t < show.duration; t += 0.25) {
                const s = sampleSongShow(show, t);
                const look = withOwn(s.look, plan?.[s.index]);
                driveLedShow(u, look, look.beatPos ?? 0, true);
                if ((look.pixel ?? 0) * (look.master ?? 1) > 0.3 && lit[u.uMove.value] !== undefined) lit[u.uMove.value] += 0.25;
            }
            expect(lit[5], `${f}: chaser`).toBeGreaterThan(15);
            expect(lit[6], `${f}: rectangle effects`).toBeGreaterThan(15);
        }
    });
    it('the rectangle moves only on a stage whose bars draw rectangles (the desert), peaks or not', async () => {
        const { driveLedShow, ledShowUniforms } = await import('@/components/home/stage/festival/ledShow');
        const u = ledShowUniforms();
        for (let beat = 0; beat < 32 * 8; beat += 8) {
            driveLedShow(u, { crowd: 1 }, beat, false);
            expect(u.uMove.value).toBeLessThan(5);
        }
        expect(STAGES.mainstage.pixelRects).toBeUndefined();
    });
    it('halves the desert aerials\' up-and-down wave; the mainstage keeps its own', () => {
        expect(STAGES.desert.headTune.aerialWave).toBe(0.5);
        expect(STAGES.mainstage.headTune.aerialWave).toBeUndefined();
        expect(STAGES.warehouse.headTune.aerialWave).toBeUndefined();
    });
});
