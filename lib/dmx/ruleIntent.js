// Rule-based reader for common patch requests ("add 8 beams and 4 washes", "fix collisions"),
// used only when no AI provider answers. It understands much less than a model, but it means
// the patch assistant still works during an outage. Returns null if it can't read the request.

const NUMBER_WORDS = {
    a: 1, an: 1, one: 1, single: 1, two: 2, pair: 2, couple: 2, three: 3, four: 4, five: 5,
    six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, dozen: 12,
    // Vague amounts: a deliberate small guess (this reader only runs when no AI is available)
    few: 3, several: 4, some: 4,
    thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
    twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};
const TENS = 'twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety';
const UNITS = 'one|two|three|four|five|six|seven|eight|nine';
// "thirty two" and "forty-five" are one number (tried before the plain words, or "thirty" would be read alone)
const COMPOUND = `(?:${TENS})[ -](?:${UNITS})`;
/** A count written as digits or words ("12", "dozen", "thirty two"). */
const toNumber = (word) => (/^\d+$/.test(word) ? Number(word) : word.split(/[ -]/).reduce((sum, w) => sum + (NUMBER_WORDS[w] ?? 0), 0));
// A number followed by "ch"/"channel" is a footprint ("a 600 channel beam"), never a count
// ("8x beams" and "8 x beams" count too)
const COUNT = `(\\d+|${COMPOUND}|${Object.keys(NUMBER_WORDS).join('|')})(?:\\s?x(?=\\s))?(?!\\s*-?\\s*(?:ch|channels?)\\b)`;
// Up to two descriptive words between the count and the type ("6 RGB wash lights", "two 24-channel spots").
// A bare number can't be filler, so "8 channel" in "10 pars in 8 channel mode" isn't read as a count.
const FILLER = `(?:(?:\\d+-(?:ch|channels?)|(?!(?:\\d+|${Object.keys(NUMBER_WORDS).join('|')})\\b)[a-z-]+)\\s+){0,2}?`;

// Longer names first so "pixel bar" isn't read as a "bar"
const TYPES = [
    ['Pixel Bar', 'pixel[ -]?bars?'],
    ['LED Par', '(?:led\\s+)?pars?'],
    ['Profile', 'profiles?'],
    ['Spot', 'spots?'],
    ['Wash', 'wash(?:es)?(?:\\s+lights?)?'],
    ['Beam', 'beams?|movers?|moving[ -]?heads?'],
    ['Strobe', 'strobes?'],
    ['Blinder', 'blinders?'],
    ['Laser', 'lasers?'],
    ['Hazer', 'hazers?|haze machines?|foggers?'],
];

const REPATCH = /\b(re-?patch|fix|clean ?up|tidy|re-?address|clash(?:es|ing)?|collisions?|overlap(?:ping|s)?|repack|squash|no gaps)\b/;
// "on each of the 3 trusses": every count is that many times over
const EACH = new RegExp(`\\beach(?: of)?(?: the)? ${COUNT}\\b`);
const CHANNELS = /\b(\d{1,3})\s*-?\s*(?:ch|channels?)\b/;

export function ruleIntent(text) {
    const t = ` ${String(text ?? '').toLowerCase()} `;
    const found = [];
    for (const [type, pattern] of TYPES) {
        const m = t.match(new RegExp(`\\b${COUNT}\\s+${FILLER}(?:${pattern})\\b`));
        if (!m) continue;
        const count = toNumber(m[1]);
        if (count >= 1) found.push({ type, count, at: m.index, end: m.index + m[0].length, said: m[0] });
    }
    const each = t.match(EACH);
    const times = each ? toNumber(each[1]) : 1;

    // the channel count belongs to the type it stands next to: in its own words ("two 24-channel spots") or in what
    // follows it up to the next type ("4 spots in 20 channel mode and 4 beams in 16 channel mode")
    const byPlace = [...found].sort((a, b) => a.at - b.at);
    const fixtures = found.map((f) => {
        const next = byPlace[byPlace.indexOf(f) + 1];
        const own = CHANNELS.exec(f.said) ?? CHANNELS.exec(t.slice(f.end, next ? next.at : t.length));
        const channels = own ? Number(own[1]) : undefined;
        return { type: f.type, count: Math.min(f.count * (times >= 1 ? times : 1), 256), ...(channels >= 1 && channels <= 512 && { channels }) };
    });

    const repatch = REPATCH.test(t);
    if (!repatch && fixtures.length === 0) return null;
    return { action: repatch ? 'repatch' : 'add', fixtures };
}
