import { opXyDrumNoteFromGm } from "./drumMidi";

export type OpXyKey = {
  midiNote: number;
  noteName: string;
  isBlack: boolean;
  /** Sound on this key in OP-XY's default drum kit, Boop. */
  drum: string;
  /** Common GM drum notes that import as drums onto this key. */
  gmNotes: number[];
};

const LOWEST_KEY = 53;
const NOTE_NAMES = "C C♯ D D♯ E F F♯ G G♯ A A♯ B".split(" ");
const DRUMS = [
  "Kick",
  "Kick 2",
  "Snare",
  "Snare 2",
  "Rim",
  "Clap",
  "Tamb",
  "Shaker",
  "Closed hat",
  "Closed hat 2",
  "Open hat",
  "Clave",
  "Low tom",
  "Ride",
  "Mid tom",
  "Crash",
  "High tom",
  "Triangle",
  "Low conga",
  "High conga",
  "Cowbell",
  "Guiro",
  "Perc",
  "Perc 2",
];
/** Kick, snare, closed and open hi-hat, and low, mid and high tom. */
const GM_EXAMPLES = [36, 38, 42, 46, 45, 47, 50];

/** OP-XY's 24 keys, low F to high E. */
export const OP_XY_KEYS: OpXyKey[] = DRUMS.map((drum, index) => {
  const midiNote = LOWEST_KEY + index;
  const noteName = NOTE_NAMES[midiNote % 12];
  return {
    midiNote,
    noteName,
    isBlack: noteName.includes("♯"),
    drum,
    gmNotes: GM_EXAMPLES.filter(
      (note) => opXyDrumNoteFromGm(note) === midiNote,
    ),
  };
});
