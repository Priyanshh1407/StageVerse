// The site's type (chosen 2026-12-11).
// Everywhere: Big Shoulders for headings (its large optical sizes are the poster cut), Instrument Sans for text.
// Crew pages: Anton for headings and IBM Plex Sans for text, like a production office's paperwork.
// Console labels (cues, BPM, DMX): IBM Plex Mono on every page.
import { Big_Shoulders, Instrument_Sans, IBM_Plex_Mono, Anton, IBM_Plex_Sans } from "next/font/google";

// (no fallback metrics exist for Big Shoulders: next/font cannot size a fallback to match)
export const headFont = Big_Shoulders({ subsets: ["latin"], axes: ["opsz"], variable: "--font-shoulders", display: "swap", adjustFontFallback: false });
export const bodyFont = Instrument_Sans({ subsets: ["latin"], variable: "--font-instrument", display: "swap" });
export const monoFont = IBM_Plex_Mono({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-plex-mono", display: "swap" });

export const crewHeadFont = Anton({ subsets: ["latin"], weight: "400", variable: "--font-anton", display: "swap" });
export const crewBodyFont = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-plex-sans", display: "swap" });
