import { gmDrumNote, opXyDrumNoteFromGm } from "./drumMidi";

export type OpXyKey = {
  midiNote: number;
  noteName: string;
  isBlack: boolean;
  /** Sound on this key in OP-XY's default drum kit, Boop. */
  drum: string;
  /** The main GM drum note that imports as drums onto this key, if any. */
  gmNote?: number;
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

/** OP-XY's 24 keys, low F to high E. */
export const OP_XY_KEYS: OpXyKey[] = DRUMS.map((drum, index) => {
  const midiNote = LOWEST_KEY + index;
  const noteName = NOTE_NAMES[midiNote % 12];
  const gmNote = gmDrumNote(midiNote);
  return {
    midiNote,
    noteName,
    isBlack: noteName.includes("♯"),
    drum,
    gmNote: opXyDrumNoteFromGm(gmNote) === midiNote ? gmNote : undefined,
  };
});
