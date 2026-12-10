'use client';

import { setEffectsFull, useFullEffects } from '@/lib/show/effectsSetting';

/**
 * The effects setting: Full (every effect) or Light (the heavier extras off: the laser glow, the puddles, the sky's
 * clouds and horizon, the picture's fringing, tone, vignette and grain, the camera shake). Remembered in the browser.
 */
export default function EffectsToggle({ className = '' }) {
    const full = useFullEffects();
    return (
        <button type="button" onClick={() => setEffectsFull(!full)} aria-pressed={!full}
            title={full ? 'Every effect is on. Switch to Light for a smoother picture on a slower computer.' : 'The heavier effects are off. Switch back to Full for every effect.'}
            className={`flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-xs font-bold ${full ? 'border-white/15 bg-white/10 hover:bg-white/20' : 'border-transparent bg-amber-300 text-black'} ${className}`}>
            Effects: {full ? 'Full' : 'Light'}
        </button>
    );
}
