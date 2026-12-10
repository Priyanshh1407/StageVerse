// The song as heard from where the visitor walks in the crowd (lib/show/walk.js walkSound): the audio element played
// through a low-pass filter (duller further back), a stereo panner (towards the side the stage is on) and a gain
// (quieter further back). Attached the first time the Walk view is picked during a song (a click or a key: the
// browser lets audio start then), and only for audio from this site or an uploaded file: a song from another site
// without CORS headers would come out of the audio graph silent. Out of the Walk view it sounds as it always did.

let context = null;
const attached = new WeakMap();

const local = (audio) => {
    try {
        const src = audio.currentSrc || audio.src;
        return src.startsWith('blob:') || new URL(src, window.location.href).origin === window.location.origin;
    } catch {
        return false;
    }
};

/** The audio element's spatial chain (made once per element), or null if it can't have one. */
export function spatialFor(audio) {
    if (!audio || typeof window === 'undefined' || !window.AudioContext) return null;
    if (attached.has(audio)) return attached.get(audio);
    if (!local(audio)) return null;
    try {
        context ??= new AudioContext();
        if (context.state === 'suspended') context.resume();
        const source = context.createMediaElementSource(audio);
        const filter = context.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 20000;
        const panner = context.createStereoPanner();
        const gain = context.createGain();
        source.connect(filter).connect(panner).connect(gain).connect(context.destination);
        const handle = {
            /** Glide to how it sounds from here: { gain, pan, cutoff }. */
            set({ gain: g = 1, pan: p = 0, cutoff = 20000 }) {
                const t = context.currentTime;
                gain.gain.setTargetAtTime(g, t, 0.15);
                panner.pan.setTargetAtTime(p, t, 0.15);
                filter.frequency.setTargetAtTime(cutoff, t, 0.2);
            },
            /** As it always sounds (out of the Walk view). */
            neutral() { this.set({ gain: 1, pan: 0, cutoff: 20000 }); },
        };
        attached.set(audio, handle);
        return handle;
    } catch {
        return null;
    }
}
