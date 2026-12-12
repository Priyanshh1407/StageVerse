// The screen strobe in songs, and the strobe lights with it, flash for flash.
// When: the last STROBE_BEATS beats of each STROBE_EVERY-beat phrase in a song's peaks (not on a drop, which has its
// own strobing). Then the screens play their strobe visual (components/home/stage/festival/mainstageVisuals.js) and
// the song's look swaps its fast strobe for a beat-locked one (strobeBeat), so the strobe lights fire once on each
// beat with the screens: one flash a beat, kept under 3 a second, the usual safe limit for flashing light.

export const STROBE_EVERY = 32;
export const STROBE_BEATS = 2;
// how fast a beat's flash fades (the same on the screens: exp(-fract(beat) * 9))
export const FLASH_DECAY = 9;

/** Whether a song's look is in a screen strobe moment now. */
export function inScreenStrobe(look) {
    if (!look || look.beatPos === undefined || (look.crowd ?? 0) < 1 || (look.dropFx ?? 0) > 0.3) return false;
    return look.beatPos % STROBE_EVERY >= STROBE_EVERY - STROBE_BEATS;
}

/** A beat-locked flash: full on the beat, fading fast before the next (0 without a beat position). */
export function beatFlash(beatPos) {
    if (beatPos === undefined) return 0;
    return Math.exp(-(beatPos - Math.floor(beatPos)) * FLASH_DECAY);
}
