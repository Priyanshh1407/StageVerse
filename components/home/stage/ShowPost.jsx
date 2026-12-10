'use client';

import { EffectComposer, Bloom, BrightnessContrast, Noise, SMAA, Vignette } from '@react-three/postprocessing';

// The picture's finish, on the homepage and the stages' test pages (one composer; its effects run as one pass):
// - the glow round every light: a little wider and softer than it was, so lights bloom into the haze
// - a touch more contrast, for deeper blacks round the light
// - a soft vignette, drawing the eye to the stage
// - a faint film grain, which also hides the banding of dark gradients (the sky, the haze)
// - edge anti-aliasing: without it thin truss bracing and fixture details sparkle
// `film`: the vignette and grain (cheap; off for a plain picture)
export default function ShowPost({ film = true }) {
    return (
        <EffectComposer multisampling={0}>
            <Bloom mipmapBlur luminanceThreshold={0.3} luminanceSmoothing={0.25} intensity={1.1} radius={0.85} resolutionScale={0.5} />
            <BrightnessContrast contrast={0.1} />
            {film && <Vignette offset={0.32} darkness={0.62} />}
            {film && <Noise premultiply opacity={0.4} />}
            <SMAA />
        </EffectComposer>
    );
}
