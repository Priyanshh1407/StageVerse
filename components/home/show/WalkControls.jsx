'use client';

import { useEffect, useRef, useState } from 'react';

const PAD = 56; // the joystick's reach (px): its knob's furthest from the centre

/**
 * The Walk view's controls over the stage (the walking itself: lib/show/walk.js, driven in ShowStage):
 * - dragging on the 3D view turns and tilts the view (mouse or finger)
 * - on a touch screen, a joystick in the bottom-left corner walks (the keys do on a keyboard: WASD, the arrows)
 * - a short hint, for a few seconds
 * Everything goes into control.current.walkInput, which the director reads each frame.
 */
export default function WalkControls({ control, surface }) {
    const [hint, setHint] = useState(true);
    // (a touch screen: the component only mounts in the browser, during a song)
    const [touch] = useState(() => typeof window !== 'undefined' && (window.matchMedia?.('(pointer: coarse)').matches ?? false));
    const [knob, setKnob] = useState({ x: 0, y: 0 });
    const pad = useRef(null);

    useEffect(() => {
        const t = setTimeout(() => setHint(false), 7000);
        return () => clearTimeout(t);
    }, []);

    // dragging on the 3D view: look round
    useEffect(() => {
        const canvas = surface.current?.querySelector('canvas');
        if (!canvas) return undefined;
        let last = null;
        const down = (e) => { last = { id: e.pointerId, x: e.clientX, y: e.clientY }; canvas.setPointerCapture?.(e.pointerId); };
        const move = (e) => {
            if (!last || e.pointerId !== last.id) return;
            const input = (control.current.walkInput ??= {});
            input.lookX = (input.lookX ?? 0) + (e.clientX - last.x);
            input.lookY = (input.lookY ?? 0) + (e.clientY - last.y);
            last.x = e.clientX;
            last.y = e.clientY;
        };
        const up = (e) => { if (last && e.pointerId === last.id) last = null; };
        const prevTouch = canvas.style.touchAction;
        canvas.style.touchAction = 'none'; // (a finger drag turns the view instead of scrolling the page)
        canvas.addEventListener('pointerdown', down);
        canvas.addEventListener('pointermove', move);
        canvas.addEventListener('pointerup', up);
        canvas.addEventListener('pointercancel', up);
        return () => {
            canvas.style.touchAction = prevTouch;
            canvas.removeEventListener('pointerdown', down);
            canvas.removeEventListener('pointermove', move);
            canvas.removeEventListener('pointerup', up);
            canvas.removeEventListener('pointercancel', up);
        };
    }, [control, surface]);

    // the joystick: how far the knob is pushed, as walking forward/back and sideways
    const steer = (e) => {
        const r = pad.current.getBoundingClientRect();
        let x = e.clientX - (r.left + r.width / 2);
        let y = e.clientY - (r.top + r.height / 2);
        const len = Math.hypot(x, y);
        if (len > PAD) { x = (x / len) * PAD; y = (y / len) * PAD; }
        setKnob({ x, y });
        (control.current.walkInput ??= {}).joy = { x: x / PAD, y: -y / PAD };
    };
    const letGo = () => {
        setKnob({ x: 0, y: 0 });
        (control.current.walkInput ??= {}).joy = { x: 0, y: 0 };
    };

    return (
        <>
            {hint && (
                <div className="pointer-events-none absolute left-1/2 top-20 z-20 -translate-x-1/2 rounded-full bg-black/70 px-4 py-2 text-sm font-semibold text-white backdrop-blur">
                    {touch ? 'Use the joystick to walk · drag to look round' : 'WASD or the arrow keys to walk · drag to look round'}
                </div>
            )}
            {touch && (
                <div ref={pad} role="presentation" aria-hidden
                    className="absolute bottom-28 left-6 z-20 h-32 w-32 touch-none rounded-full border border-white/25 bg-black/40 backdrop-blur"
                    onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); steer(e); }}
                    onPointerMove={(e) => e.buttons && steer(e)}
                    onPointerUp={letGo} onPointerCancel={letGo}>
                    <div className="absolute left-1/2 top-1/2 h-12 w-12 rounded-full bg-white/70"
                        style={{ transform: `translate(calc(-50% + ${knob.x}px), calc(-50% + ${knob.y}px))` }} />
                </div>
            )}
        </>
    );
}
