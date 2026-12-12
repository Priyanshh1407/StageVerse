import { describe, expect, it } from 'vitest';
import { EYE, FLIGHT, SPEED, startWalk, stepWalk, walkBass, walkClarity, walkBounds, walkFlight, walkNear, walkSound, walkView } from '@/lib/show/walk';

const AREA = { x: 30, z0: 4.4, z1: 26 };

describe('walking in the crowd', () => {
    it('starts in the middle of the crowd, facing the stage', () => {
        const w = startWalk(AREA);
        expect(w.x).toBe(0);
        expect(w.z).toBeGreaterThan(AREA.z0);
        expect(w.z).toBeLessThan(AREA.z1);
        const v = walkView(w);
        expect(v.pos[1]).toBe(EYE);
        expect(v.target[2]).toBeLessThan(v.pos[2]); // looking towards the stage (-z)
    });

    it('walks forward towards the stage at a walking pace, never faster diagonally', () => {
        const w = startWalk(AREA);
        const z = w.z;
        stepWalk(w, { forward: 1 }, 0.5, walkBounds(AREA));
        expect(z - w.z).toBeCloseTo(SPEED * 0.1, 5); // (a step is capped at 0.1 s)
        const d = startWalk(AREA);
        const before = [d.x, d.z];
        stepWalk(d, { forward: 1, side: 1 }, 0.1, walkBounds(AREA));
        expect(Math.hypot(d.x - before[0], d.z - before[1])).toBeCloseTo(SPEED * 0.1, 5);
        expect(d.x).toBeGreaterThan(0); // right is +x
    });

    it('stays inside the audience area, however far it walks', () => {
        const w = startWalk(AREA);
        const b = walkBounds(AREA);
        for (let i = 0; i < 400; i++) stepWalk(w, { forward: 1, side: -1 }, 0.1, b);
        expect(w.x).toBeGreaterThanOrEqual(-b.x);
        expect(w.z).toBeGreaterThanOrEqual(b.z0);
        for (let i = 0; i < 400; i++) stepWalk(w, { forward: -1, side: 1 }, 0.1, b);
        expect(w.x).toBeLessThanOrEqual(b.x);
        expect(w.z).toBeLessThanOrEqual(b.z1);
    });

    it('never goes past the crowd barrier, nor round its ends', () => {
        const desert = { x: 30, z0: 4.4, z1: 26 };
        const warehouse = { x: 26, z0: -1, z1: 26 };
        const home = { x: 17, z0: 7, z1: 15.5 };
        for (const [area, barrier] of [[desert, { width: 58, z: 3.2 }], [warehouse, { width: 52, z: -1.2 }], [home, { width: 32, z: 6 }]]) {
            const b = walkBounds(area, barrier);
            const w = startWalk(area);
            for (const side of [-1, 1]) {
                for (let i = 0; i < 400; i++) stepWalk(w, { forward: 1, side }, 0.1, b);
                expect(w.z).toBeGreaterThan(barrier.z + 0.5);
                expect(Math.abs(w.x)).toBeLessThan(barrier.width / 2);
            }
        }
        // (the mainstage's barrier is wider and further forward than its crowd: no change there)
        expect(walkBounds({ x: 40, z0: 4.4, z1: 26 }, { width: 92, z: 3.2 })).toEqual(walkBounds({ x: 40, z0: 4.4, z1: 26 }));
    });

    it('turns with a drag and never looks past straight up or down', () => {
        const w = startWalk(AREA);
        stepWalk(w, { lookX: 100 }, 0.016, walkBounds(AREA));
        expect(w.yaw).toBeLessThan(0); // dragging right turns right
        stepWalk(w, { lookY: -100000 }, 0.016, walkBounds(AREA));
        expect(w.pitch).toBeLessThan(Math.PI / 2);
        stepWalk(w, { lookY: 100000 }, 0.016, walkBounds(AREA));
        expect(w.pitch).toBeGreaterThan(-Math.PI / 2);
    });

    it('flies in from where the camera was, over the crowd, and lands on the walk', () => {
        const w = startWalk(AREA);
        const from = { pos: [0, 20, 60], target: [0, 5, 0] };
        expect(walkFlight(0, from, w, AREA).pos).toEqual(from.pos);
        const mid = walkFlight(FLIGHT / 2, from, w, AREA);
        expect(mid.pos[1]).toBeGreaterThan(EYE + 5); // up over the crowd on the way
        expect(walkFlight(FLIGHT, from, w, AREA)).toBeNull();
        const end = walkFlight(FLIGHT - 1e-4, from, w, AREA);
        walkView(w).pos.forEach((v, i) => expect(end.pos[i]).toBeCloseTo(v, 2));
    });

    it('puts the walk on the festival grounds with the stage', () => {
        const place = { position: [100, 0, 50], turn: Math.PI };
        const v = walkView(startWalk(AREA), place);
        expect(v.pos[0]).toBeCloseTo(100);
        expect(v.pos[2]).toBeLessThan(50); // (turned round: the crowd's +z is the grounds' -z)
    });

    it('sounds quieter and duller further back, and from the side the stage is on', () => {
        const near = walkSound({ x: 0, z: 6, yaw: 0, pitch: 0 });
        const far = walkSound({ x: 0, z: 70, yaw: 0, pitch: 0 });
        expect(far.gain).toBeLessThan(near.gain);
        expect(far.cutoff).toBeLessThan(near.cutoff);
        expect(Math.abs(near.pan)).toBeLessThan(0.01);
        // standing to the right of the stage: it is on the left
        expect(walkSound({ x: 20, z: 10, yaw: 0, pitch: 0 }).pan).toBeLessThan(-0.3);
        // facing away: duller than facing it
        expect(walkSound({ x: 0, z: 20, yaw: Math.PI, pitch: 0 }).cutoff).toBeLessThan(walkSound({ x: 0, z: 20, yaw: 0, pitch: 0 }).cutoff);
        // facing right, the stage (ahead of where it was) is now on the left
        expect(walkSound({ x: 0, z: 20, yaw: -Math.PI / 2, pitch: 0 }).pan).toBeLessThan(-0.5);
    });

    it('keeps the bass clear in front of the subwoofers: low mids cut, presence lifted, room to boost', () => {
        const front = walkSound({ x: 0, z: 6, yaw: 0, pitch: 0 }, 0);
        expect(front.bass).toBe(8);
        expect(front.mud).toBeLessThan(-3);
        expect(front.presence).toBeGreaterThan(2);
        // trimmed for the boost, still louder than the back of the field
        expect(front.gain).toBeLessThan(1);
        expect(front.gain).toBeGreaterThan(walkSound({ x: 0, z: 70, yaw: 0, pitch: 0 }, 0).gain);
        // nothing changes where the bass isn't boosted
        expect(walkClarity(0)).toEqual({ mud: 0, presence: 0, trim: 1 });
        expect(walkClarity(-3)).toEqual({ mud: 0, presence: 0, trim: 1 });
    });

    it('thumps right in front of the subwoofers, as mixed in the middle, a little thinner at the back', () => {
        expect(walkBass(5)).toBe(8);
        expect(walkBass(14)).toBeGreaterThan(0);
        expect(walkBass(14)).toBeLessThan(8);
        expect(walkBass(20)).toBeCloseTo(0);
        expect(walkBass(60)).toBe(-3);
        expect(walkBass(90)).toBe(-3);
        const front = walkSound({ x: 0, z: 6, yaw: 0, pitch: 0 }, 0);
        const middle = walkSound({ x: 0, z: 20, yaw: 0, pitch: 0 }, 0);
        const back = walkSound({ x: 0, z: 70, yaw: 0, pitch: 0 }, 0);
        expect(front.bass).toBeGreaterThan(middle.bass);
        expect(middle.bass).toBeGreaterThan(back.bass);
    });

    it('shows the subwoofers a little up close, fading walking back', () => {
        expect(walkNear({ x: 0, z: 6 }, 0)).toBe(1);
        const mid = walkNear({ x: 0, z: 17 }, 0);
        expect(mid).toBeGreaterThan(0);
        expect(mid).toBeLessThan(1);
        expect(walkNear({ x: 0, z: 30 }, 0)).toBe(0);
    });
});
