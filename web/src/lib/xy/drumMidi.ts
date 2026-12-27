export const GM_DRUM_MIDI_CHANNEL = 9;

/**
 * GM drum note for each OP-XY drum key, 53 (low F) to 76 (high E), confirmed
 * on the device with the Boop kit. xybuddy's XYPianoRollAudioEngine.swift has
 * the same map.
 */
const OP_XY_TO_GM_DRUM_NOTE: Record<number, number> = {
  53: 36, // kick
  54: 35, // kick 2
  55: 38, // snare
  56: 40, // snare 2
  57: 37, // rim
  58: 39, // clap
  59: 54, // tambourine
  60: 70, // shaker: maracas
  61: 42, // closed hat
  62: 44, // closed hat 2: pedal hat
  63: 46, // open hat
  64: 75, // clave
  65: 45, // low tom
  66: 51, // ride
  67: 47, // mid tom
  68: 49, // crash
  69: 50, // high tom
  70: 81, // triangle
  71: 64, // low conga
  72: 63, // high conga
  73: 56, // cowbell
  74: 73, // guiro
  75: 67, // metal percussion: agogo
  76: 76, // percussion 2: wood block
};

/**
 * OP-XY drum key for each GM drum. Whistles, cuicas and the vibraslap have no
 * counterpart and keep their note.
 */
const GM_TO_OP_XY_DRUM_NOTE: Record<number, number> = {
  35: 53, // kicks
  36: 53,
  37: 57, // side stick
  38: 55, // acoustic snare
  39: 58, // clap
  40: 56, // electric snare
  41: 65, // floor toms
  43: 65,
  45: 65, // low tom
  47: 67, // low-mid tom
  48: 69, // high-mid tom
  50: 69, // high tom
  42: 61, // closed hat
  44: 61, // pedal hat
  46: 63, // open hat
  49: 68, // crashes, china and splash
  52: 68,
  55: 68,
  57: 68,
  51: 66, // rides and ride bell
  53: 66,
  59: 66,
  54: 59, // tambourine
  56: 73, // cowbell
  60: 72, // bongos
  61: 71,
  62: 72, // congas
  63: 72,
  64: 71,
  65: 69, // timbales
  66: 67,
  67: 75, // agogos
  68: 75,
  69: 60, // cabasa, maracas and shaker
  70: 60,
  82: 60,
  73: 74, // guiros
  74: 74,
  75: 64, // claves
  76: 76, // wood blocks
  77: 76,
  80: 70, // triangles
  81: 70,
};

export function isDrumTrackIndex(trackIndex: number): boolean {
  return trackIndex === 0 || trackIndex === 1;
}

export function gmDrumNote(note: number): number {
  return OP_XY_TO_GM_DRUM_NOTE[note] ?? note;
}

export function opXyDrumNoteFromGm(note: number): number {
  return GM_TO_OP_XY_DRUM_NOTE[note] ?? note;
}

export function outputMidiChannelForTrack(trackIndex: number): number {
  return isDrumTrackIndex(trackIndex) ? GM_DRUM_MIDI_CHANNEL : trackIndex;
}

export function outputMidiNoteForTrack(
  trackIndex: number,
  note: number,
): number {
  return isDrumTrackIndex(trackIndex) ? gmDrumNote(note) : note;
}
