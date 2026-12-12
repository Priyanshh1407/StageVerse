'use client';

import { useEffect, useState } from 'react';
import { FEATURES } from '@/lib/features';

// Rendering budget for the 3D show:
//   0  no 3D: static poster + 2D lights (no WebGL, "reduce motion", very weak devices)
//   1  integrated GPUs (e.g. Intel Iris Xe): 64 moving heads, bloom (rendered at half resolution), dpr 1
//   2  discrete GPUs: the same 64 heads and bloom, dpr up to 1.5 (sharper)
// The three rig sizes a visitor can pick on the lighting desk (52 is the minimum that still
// looks like a full concert rig)
export const BEAM_COUNTS = [64, 96, 140];

export const TIER_SETTINGS = {
    0: { beams: 0, bloom: false, dpr: 1 },
    // Full-scene benchmark on an Iris Xe: 140 beams, and 100 + bloom at native DPR, all held 60 FPS
    // (1% low 58), so integrated GPUs get bloom too; the auto step-down turns it off first if needed
    // Moving heads are the detailed model (~16.5k vertices each), so counts stay moderate
    // Every machine starts with the same rig (64 moving heads); a stronger GPU gets sharper rendering,
    // not more fixtures. Visitors can raise the count on the lighting desk (96, 140).
    // Bloom is off everywhere for now (decided 2026-11-12); NEXT_PUBLIC_FEATURE_BLOOM=on brings it back
    1: { beams: 64, bloom: FEATURES.bloom, dpr: 1 },
    2: { beams: 64, bloom: FEATURES.bloom, dpr: [1, 1.5] },
};

function hasWebGL() {
    try {
        const canvas = document.createElement('canvas');
        return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
    } catch {
        return false;
    }
}

/**
 * The stronger-machine finish (god rays, background blur, smoother edges): on by itself on tier 2 with Effects:
 * Full. ?quality=high turns it on anywhere (tier 2), ?quality=off turns it off, for testing and comparing.
 * Returns 'high', 'off' or null (decided by the tier).
 */
export function qualityForced() {
    if (typeof window === 'undefined') return null;
    const q = new URLSearchParams(window.location.search).get('quality');
    return q === 'high' || q === 'off' ? q : null;
}

/** Whether this machine runs the stronger-machine finish at all: the top tier, or ?quality=high (not ?quality=off). */
export function highCapable(tier) {
    const forced = qualityForced();
    if (forced === 'off') return false;
    return forced === 'high' || tier === 2;
}

/** Whether the finish runs now: a capable machine, Effects: Full, and not turned off on the lighting desk. */
export function highQuality(tier, full, wanted = true) {
    return highCapable(tier) && full && wanted;
}

/** Decisions that need no measuring: ?tier= override, ?quality=high, "reduce motion", no WebGL. */
function quickDecision() {
    if (typeof window === 'undefined') return null;
    const forced = new URLSearchParams(window.location.search).get('tier');
    if (['0', '1', '2'].includes(forced)) return Number(forced);
    if (qualityForced() === 'high' && hasWebGL()) return 2;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || !hasWebGL()) return 0;
    return null; // needs the GPU benchmark
}

/**
 * Picks a tier once on the client. `?tier=0|1|2` overrides it, for testing every
 * tier on one machine. Returns null until decided (render nothing heavy meanwhile).
 * Use only in client-rendered components (the canvas is loaded with ssr: false).
 */
export function useQualityTier() {
    const [tier, setTier] = useState(quickDecision);

    useEffect(() => {
        if (tier !== null) return;
        let cancelled = false;
        // detect-gpu benchmarks the GPU model; its data is self-hosted (no third-party request)
        import('detect-gpu')
            .then(({ getGPUTier }) => getGPUTier({ benchmarksURL: '/gpu-benchmarks' }))
            .then(({ tier: gpuTier, isMobile }) => {
                if (cancelled) return;
                if (gpuTier <= 0 || (isMobile && gpuTier <= 1)) setTier(0);
                else setTier(gpuTier >= 3 && !isMobile ? 2 : 1);
            })
            .catch(() => { if (!cancelled) setTier(1); }); // unknown GPU: assume integrated graphics
        return () => { cancelled = true; };
    }, [tier]);

    return tier;
}
