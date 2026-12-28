import { describe, it, expect } from 'vitest';
import { VENUE_SOUND, SPARE_VENUES, venueFor, roomAmount, impulseResponse } from '@/lib/show/venueSound';
import { walkSound } from '@/lib/show/walk';
import { PLAY_STAGES } from '@/components/home/show/tour';

describe('venue sound', () => {
    it('only the warehouse has an echo, and a little one: every other stage sounds as the song does', () => {
        expect(Object.keys(VENUE_SOUND)).toEqual(['organizer']);
        expect(venueFor('organizer').reverb.wet).toBeLessThanOrEqual(0.15);
        expect(venueFor('organizer').slap.wet).toBeLessThanOrEqual(0.06);
        for (const stage of ['home', 'artist', 'fan', 'nowhere']) expect(venueFor(stage), stage).toBeNull();
        // (the rooms made for the others are kept, but nothing reads them)
        expect(Object.keys(SPARE_VENUES).sort()).toEqual(['artist', 'fan']);
    });
    it('every profile is on a real stage and stays small enough not to wash the song out', () => {
        const keys = PLAY_STAGES.map((s) => s.key);
        for (const [key, v] of Object.entries(VENUE_SOUND)) {
            expect(keys).toContain(key);
            expect(v.reverb?.wet ?? 0).toBeLessThanOrEqual(0.3);
            expect(v.slap?.wet ?? 0).toBeLessThanOrEqual(0.12);
            // (an echo that feeds back too much never dies away)
            expect(v.slap?.feedback ?? 0).toBeLessThan(0.5);
            expect(v.reverb?.seconds ?? 1).toBeLessThanOrEqual(4);
        }
    });
    it('the room grows from 1 at the front to 2 at the back', () => {
        expect(roomAmount(0)).toBe(1);
        expect(roomAmount(0.5)).toBe(1.5);
        expect(roomAmount(5)).toBe(2);
        expect(roomAmount(-1)).toBe(1);
    });
    it('the walk asks for more room the further back it is', () => {
        const front = walkSound({ x: 0, z: -4, yaw: 0 }, -6);
        const back = walkSound({ x: 0, z: 60, yaw: 0 }, -6);
        expect(back.room).toBeGreaterThan(front.room);
        expect(front.room).toBeGreaterThanOrEqual(1);
        expect(back.room).toBeLessThanOrEqual(2);
    });
    it('the reverb tail dies away: loud at the start, silent at the end, the right length', () => {
        const [l, r] = impulseResponse(2, 3, 1000, () => 1);
        expect(l).toHaveLength(2000);
        expect(r).toHaveLength(2000);
        expect(l[0]).toBeGreaterThan(0.99);
        expect(l[1999]).toBeLessThan(0.001);
        expect(l[1000]).toBeCloseTo(0.125, 2);
    });
});
