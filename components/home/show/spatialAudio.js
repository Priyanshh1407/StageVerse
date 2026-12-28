// The song as heard from where the visitor walks in the crowd (lib/show/walk.js walkSound): the audio element played
// through a low-pass filter (duller further back), a stereo panner (towards the side the stage is on) and a gain
// (quieter further back). Attached the first time the Walk view is picked during a song (a click or a key: the
// browser lets audio start then), and only for audio from this site or an uploaded file: a song from another site
// without CORS headers would come out of the audio graph silent. Out of the Walk view it sounds as it always did.

import { impulseResponse } from '@/lib/show/venueSound';

let context = null;
// (the bass peak's gain per dB of the walk's bass)
const BASS_PEAK = 1.2;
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
        // (the inaudible rumble under 25 Hz out: boosted, it only muddies and makes small speakers distort)
        const rumble = context.createBiquadFilter();
        rumble.type = 'highpass';
        rumble.frequency.value = 25;
        rumble.Q.value = 0.7;
        // (the bass: a punch around 60 Hz, the kick's thump, up right in front of the subwoofers, flat in the middle,
        // down a little at the back; a peak, not a shelf, so the low mids above it don't swell. Its peak is 1.2x the
        // walk's bass, so with the level trim the thump still comes out ~+6-7 dB over the mix.)
        const bass = context.createBiquadFilter();
        bass.type = 'peaking';
        bass.frequency.value = 60;
        bass.Q.value = 0.7;
        bass.gain.value = 0;
        // (with the bass up: the boxy low mids cut and the vocals and attack lifted, so it stays clear)
        const mud = context.createBiquadFilter();
        mud.type = 'peaking';
        mud.frequency.value = 300;
        mud.Q.value = 1.1;
        mud.gain.value = 0;
        const presence = context.createBiquadFilter();
        presence.type = 'peaking';
        presence.frequency.value = 3000;
        presence.Q.value = 0.8;
        presence.gain.value = 0;
        const panner = context.createStereoPanner();
        const gain = context.createGain();
        // (a limiter last: the boost never clips into distortion; it only touches the loudest peaks)
        const limiter = context.createDynamicsCompressor();
        limiter.threshold.value = -2;
        limiter.knee.value = 0;
        limiter.ratio.value = 20;
        limiter.attack.value = 0.002;
        limiter.release.value = 0.12;
        source.connect(rumble).connect(bass).connect(mud).connect(presence).connect(filter).connect(panner).connect(gain).connect(limiter).connect(context.destination);
        // The venue's room (lib/show/venueSound.js): sends off the panned sound into a reverb and a slap echo, mixed
        // back in before the gain, so they get quieter with distance like the rest. Both silent until a venue sets them.
        const roomIn = context.createGain();           // the bass never goes into the room
        const roomHigh = context.createBiquadFilter();
        roomHigh.type = 'highpass';
        roomHigh.frequency.value = 180;
        const delayPre = context.createDelay(0.2);
        const reverb = context.createConvolver();
        const roomDamp = context.createBiquadFilter();
        roomDamp.type = 'lowpass';
        roomDamp.frequency.value = 6000;
        const roomWet = context.createGain();
        roomWet.gain.value = 0;
        panner.connect(roomIn).connect(roomHigh).connect(delayPre).connect(reverb).connect(roomDamp).connect(roomWet).connect(gain);
        const slapIn = context.createGain();
        const slapDelay = context.createDelay(1);
        const slapTone = context.createBiquadFilter();
        slapTone.type = 'lowpass';
        slapTone.frequency.value = 3200;
        const slapBack = context.createGain();
        slapBack.gain.value = 0;
        const slapWet = context.createGain();
        slapWet.gain.value = 0;
        panner.connect(slapIn).connect(slapDelay).connect(slapTone).connect(slapWet).connect(gain);
        slapTone.connect(slapBack).connect(slapDelay);
        let venue = null;
        let room = 1;
        const applyRoom = () => {
            const t = context.currentTime;
            roomWet.gain.setTargetAtTime((venue?.reverb?.wet ?? 0) * room, t, 0.3);
            slapWet.gain.setTargetAtTime((venue?.slap?.wet ?? 0) * room, t, 0.3);
        };
        const handle = {
            /** Glide to how it sounds from here: { gain, pan, cutoff, bass, mud, presence (dB) }. */
            set({ gain: g = 1, pan: p = 0, cutoff = 20000, bass: lows = 0, mud: mids = 0, presence: lift = 0, room: more = 1 }) {
                const t = context.currentTime;
                if (more !== room) { room = more; applyRoom(); }
                gain.gain.setTargetAtTime(g, t, 0.15);
                panner.pan.setTargetAtTime(p, t, 0.15);
                filter.frequency.setTargetAtTime(cutoff, t, 0.2);
                bass.gain.setTargetAtTime(lows * BASS_PEAK, t, 0.25);
                mud.gain.setTargetAtTime(mids, t, 0.25);
                presence.gain.setTargetAtTime(lift, t, 0.25);
            },
            /** As it always sounds (out of the Walk view). */
            neutral() { this.set({ gain: 1, pan: 0, cutoff: 20000, bass: 0, mud: 0, presence: 0, room: 1 }); },
            /** The venue's room (a profile from lib/show/venueSound.js), or null for none. */
            venue(profile) {
                venue = profile ?? null;
                const r = venue?.reverb;
                if (r) {
                    const [l, rr] = impulseResponse(r.seconds, r.decay, context.sampleRate);
                    const buffer = context.createBuffer(2, l.length, context.sampleRate);
                    buffer.copyToChannel(l, 0);
                    buffer.copyToChannel(rr, 1);
                    reverb.buffer = buffer;
                    delayPre.delayTime.value = r.preDelay ?? 0;
                    roomDamp.frequency.value = r.damp ?? 6000;
                }
                if (venue?.slap) {
                    slapDelay.delayTime.value = venue.slap.time;
                    slapBack.gain.value = venue.slap.feedback;
                }
                applyRoom();
            },
        };
        attached.set(audio, handle);
        return handle;
    } catch {
        return null;
    }
}
