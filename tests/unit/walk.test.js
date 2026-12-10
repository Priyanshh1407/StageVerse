import { describe, expect, it } from 'vitest';
import { EYE, FLIGHT, SPEED, startWalk, stepWalk, walkBounds, walkFlight, walkSound, walkView } from '@/lib/show/walk';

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
});
