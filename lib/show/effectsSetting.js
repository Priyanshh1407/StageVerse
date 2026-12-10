// The visitor's effects setting: 'full' (every effect) or 'light' (the heavier extras off, for a weaker machine):
// the glow round the lasers, the puddles, the sky's clouds and horizon, the picture's fringing, tone, vignette and
// grain, and the camera shake. Kept in the browser (localStorage), the same on every page. Components read it each
// frame (effectsFull()) or, where it changes what they render, through useFullEffects().

import { useSyncExternalStore } from 'react';

const KEY = 'sv-effects';
const listeners = new Set();
let full = null;

function load() {
    if (full !== null) return full;
    try {
        full = typeof window === 'undefined' ? true : window.localStorage.getItem(KEY) !== 'light';
    } catch {
        full = true;
    }
    return full;
}

/** Whether every effect is on (the default). */
export const effectsFull = () => load();

/** Switch every effect on (true) or the heavier extras off (false); remembered in the browser. */
export function setEffectsFull(on) {
    full = Boolean(on);
    try { window.localStorage.setItem(KEY, full ? 'full' : 'light'); } catch { /* private mode: this visit only */ }
    listeners.forEach((fn) => fn());
}

function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
}

/** The setting, for a component that renders differently with it (it re-renders when it changes). */
export function useFullEffects() {
    return useSyncExternalStore(subscribe, effectsFull, () => true);
}
