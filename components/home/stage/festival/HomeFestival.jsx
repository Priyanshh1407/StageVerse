// The festival grounds on the homepage: the warehouse, the desert stage and the mainstage standing outside the
// gate (components/home/show/tour.js SITE). Each is its test page's own scene (FestivalScene, embedded: every
// fixture, effect, the crowd and the performer, as many as on its test page), turned to face the avenue, and lit
// by its own level (control.levels, set by the director as the camera walks between them):
// - on the walk through the personas, a lit stage plays its persona's own look with every light group on but low,
//   its persona on the LED wall as the focus; an unlit one keeps a faint standby glow
// - in the playground, the stage the camera is at plays what the playground plays there (the idle show, the
//   lighting desk, or a song with that stage's own cues: control.siteLook)

import { useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { STAGES } from '@/lib/show/stages';
import { toGround } from '@/lib/show/stages/festival';
import { SITE, personaAt } from '@/components/home/show/tour';
import { sampleCueSheet } from '@/lib/show/timeline';
import FestivalScene from './FestivalScene';

const STANDBY = 0.05; // how lit an unlit stage stays
/**
 * This stage's look: its persona's own look from the scroll (the role's held look, whatever the scroll is doing
 * while the camera is still walking), every light group on as on the homepage's stage but kept low, so the
 * persona on the screen is the focus; at its own light level.
 */
function dim(own, look, control, key) {
    const c = control.current;
    const level = c?.levels?.[key] ?? 0;
    // the playground at this stage: what it plays here (the idle show, the desk, or a song with this stage's cues)
    if (c?.siteKey === key && c.siteLook) {
        own.current = { ...c.siteLook, master: (c.siteLook.master ?? 1) * Math.max(STANDBY, level) };
        return;
    }
    const role = personaAt(key);
    const base = role && c?.sheet ? sampleCueSheet(c.sheet, role.at + role.hold / 2).look : look.current;
    // the opening shot from the sky: every stage on the grounds playing its show for real, so the festival shows
    // (ShowStage's introFrame: control.introLit, fading to 0 as the camera comes down to the gate)
    const intro = c?.introLit ?? 0;
    const groups = intro > 0.01 ? mixGroups(LOW, INTRO_LOOK, intro) : LOW;
    own.current = { ...base, ...groups, master: (base.master ?? 1) * Math.max(STANDBY, level) };
}
// every group on, low (the persona looks' own levels), the floor beams allowed to be dim (dimRig), no lasers or strobes
const LOW = { beams: 0.2, sides: 0.2, floor: 0.2, wash: 0.32, pixel: 0.28, laser: 0, strobe: 0, blinder: 0, strobeRandom: 0, dimRig: 1, house: 0 };
// the opening shot: the beams up and sweeping the sky, the screens and washes on
const INTRO_LOOK = { beams: 1, sides: 1, floor: 0.7, wash: 0.7, pixel: 0.9, laser: 0, strobe: 0, blinder: 0, strobeRandom: 0, dimRig: 0, house: 0 };
const mixGroups = (a, b, k) => Object.fromEntries(Object.keys(a).map((key) => [key, a[key] + (b[key] - a[key]) * k]));

/** Whether the playground is at this stage (it then shows the wordmark): a state change only when it changes. */
function watchPlay(now, set, control, key) {
    const at = control.current?.siteKey === key;
    if (at !== now.current) { now.current = at; set(at); }
}

function SiteStage({ siteKey, look, control, count, quality }) {
    const place = SITE[siteKey];
    const stage = STAGES[place.stage];
    const own = useRef(look.current);
    useFrame(() => {
        dim(own, look, control, siteKey);
        // the homepage's scene reads it: its room light and camera white-out follow this stage's strobes
        const c = control.current;
        if (!c) return;
        (c.stageLooks ??= {})[siteKey] = own.current;
        (c.stageBlinders ??= {})[siteKey] = 8; // (the live stage's reference: the room flashes as brightly as it does there)
    });
    // its persona on the LED wall during the walk through the personas; the StageVerse wordmark in the playground
    // and during a song played here
    const [playing, setPlaying] = useState(false);
    const playingNow = useRef(false);
    useFrame(() => watchPlay(playingNow, setPlaying, control, siteKey));
    const screen = useMemo(() => {
        const r = personaAt(siteKey);
        return !playing && r ? { kind: 'role', key: r.key, line: r.line } : { kind: 'brand' };
    }, [siteKey, playing]);
    // the point the beams focus on, on the grounds (the rig itself is turned with the stage)
    const focus = useMemo(() => toGround(place, stage.focus), [place, stage]);
    return (
        <group position={place.position} rotation={[0, place.turn, 0]}>
            <FestivalScene stage={stage} look={own} count={count} quality={quality} control={control} bloom={false} embedded focusWorld={focus} screen={screen} />
        </group>
    );
}

/** The three stages on the grounds outside the gate. `count`: moving heads per stage (as on the test pages). */
export default function HomeFestival({ look, control, count = 96, quality = 'low' }) {
    return Object.keys(SITE).map((key) => (
        <SiteStage key={key} siteKey={key} look={look} control={control} count={count} quality={quality} />
    ));
}
