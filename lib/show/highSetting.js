// The stronger-machine finish (god rays, background blur, smoother edges: components/home/stage/HighPost.jsx).
// - capable: whether this machine runs it (the top quality tier, or ?quality=high), set by the 3D stage once it knows
// - wanted: the visitor's choice on the lighting desk (on by default; off for a smoother frame rate), kept in the
//   browser like the Effects setting
// The desk shows its switch only where `capable` is true, so laptops on the normal quality never see it.

import { useSyncExternalStore } from 'react';

const KEY = 'sv-high';
const listeners = new Set();
let wanted = null;
let capable = false;

function load() {
    if (wanted !== null) return wanted;
    try {
        wanted = typeof window === 'undefined' ? true : window.localStorage.getItem(KEY) !== 'off';
    } catch {
        wanted = true;
    }
    return wanted;
}

const notify = () => listeners.forEach((fn) => fn());
function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
}

/** Whether the visitor wants the finish (the default) or turned it off on the desk. */
export const highWanted = () => load();

/** Turn the finish on or off; remembered in the browser. */
export function setHighWanted(on) {
    wanted = Boolean(on);
    try { window.localStorage.setItem(KEY, wanted ? 'on' : 'off'); } catch { /* private mode: this visit only */ }
    notify();
}

/** Set by the 3D stage: whether this machine runs the finish. */
export function setHighCapable(on) {
    if (capable === Boolean(on)) return;
    capable = Boolean(on);
    notify();
}

export const useHighWanted = () => useSyncExternalStore(subscribe, highWanted, () => true);
export const useHighCapable = () => useSyncExternalStore(subscribe, () => capable, () => false);
