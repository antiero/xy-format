import { decodeProject, encodeProject } from "./rle";
import { GLOBAL_SCENE_LENGTH, GLOBAL_TIME_SIGNATURE } from "./projectConfig";

export {
  GLOBAL_SCENE_LENGTH,
  GLOBAL_TIME_SIGNATURE,
  SCENE_LENGTH_NAMES,
  TIME_SIGNATURE_NAMES,
} from "./projectConfig";
export type {
  ProjectTimeSignature,
  ProjectTimeSignatureRaw,
  SceneLengthModeRaw,
} from "./projectConfig";

export const TRACK_BASE0 = 0x0d79;
export const TRACK_STRIDE = 17876;
export const TRACK_COUNT = 16;
export const MAX_PATTERNS_PER_TRACK = 16;
export const MAX_NOTES_PER_PATTERN = 120;

export const OFF_PATTERN_STEPS = 0x01;
export const OFF_BARS = OFF_PATTERN_STEPS;
export const OFF_SCALE = 0x06;
export const OFF_QUANTIZATION = 0x07;
export const OFF_TRACK_GROOVE = 0x08;
export const OFF_PRISTINE = 0x11;
export const OFF_PLOCK_SHAPE = 0x3056;
export const OFF_PLOCK_VALUES = 0x02a0;
export const PLOCK_VALUE_ROW_SIZE = 84;
export const OFF_PLOCK_STEP_FLAGS = 0x2c4e;
export const PLOCK_STEP_FLAG_ROW_SIZE = 8;
export const OFF_STEP_COMPONENTS = 0x3057;
export const STEP_COMPONENT_ROW_SIZE = 16;
export const OFF_ENGINE = 0x14;
export const OFF_PRESET_PATH = 0x453f;
export const PRESET_PATH_MAX = 48;
export const OFF_NOTE_COUNT = 0x456f;
export const NOTE_SIZE = 12;
const PERFORMANCE_LANES = 3;
const PERFORMANCE_FRAME_SIZE = 4;
export const STEP_TICKS = 480;

export const GLOBAL_TEMPO = 0x00;
export const GLOBAL_MIDI_CHANNEL = 0x55;

export const SCENE_SLOT0 = 0x95;
export const SCENE_SLOT_SIZE = 33;
export const SCENE_MUTE_VALUE = 2;
export const SCENE_COUNT = 99;
export const SONG_FOOTER_SLOTS = 14;
export const SONG_DEFAULT_SLOT_SIZE = 4;
export const SONG_MAX_CHAIN = 96;

const TRACK_HEADER_MAGIC = [0xff, 0x00, 0xfc, 0x00];
const TRACK_TO_SCENE_SLOT_DELTA = TRACK_BASE0 - SCENE_SLOT0;

function clampPatternIndex(patternIndex: number): number {
  return Math.max(
    0,
    Math.min(MAX_PATTERNS_PER_TRACK - 1, Math.trunc(patternIndex || 0)),
  );
}

export type PatternNoteInput = {
  step: number;
  note: number;
  velocity?: number;
  tickOffset?: number;
  tick_offset?: number;
  gateTicks?: number;
  gate_ticks?: number;
};

export type ArrangementPatternInput =
  | PatternNoteInput[]
  | {
      notes?: PatternNoteInput[];
      steps?: number;
      bars?: number;
    };

export type TrackPatternMap = Record<number, ArrangementPatternInput[]>;
export type TrackTemplateMap = Record<number, number>;

export type RawNoteRecord = {
  id: string;
  index: number;
  tick: number;
  gate: number;
  note: number;
  velocity: number;
  flags0: number;
  flags1: number;
};

export type PatternMetadata = {
  patternIndex: number;
  steps: number;
  scaleRaw: number;
  noteCount: number;
};

export type SongChain = {
  index: number;
  sceneChain: number[];
  loop: boolean;
  supported: boolean;
};

function hasBytesAt(
  source: Uint8Array,
  offset: number,
  expected: number[],
): boolean {
  if (offset < 0 || offset + expected.length > source.length) return false;
  return expected.every((value, index) => source[offset + index] === value);
}

function hasPlausiblePatternHeader(
  image: Uint8Array,
  start: number,
  leaderOnly: boolean,
): boolean {
  if (start < 0 || start + OFF_NOTE_COUNT >= image.length) return false;
  const countOrClone = image[start];
  if (leaderOnly ? countOrClone < 1 || countOrClone > 16 : countOrClone > 16) {
    return false;
  }
  const steps = image[start + OFF_PATTERN_STEPS];
  if (steps < 1 || steps > 64) return false;
  if (!hasBytesAt(image, start + 7, TRACK_HEADER_MAGIC)) return false;
  return image[start + OFF_NOTE_COUNT] <= 120;
}

function scanPatternHeaders(image: Uint8Array, leaderOnly: boolean): number[] {
  const starts: number[] = [];
  const limit = image.length - OFF_NOTE_COUNT;
  for (let start = 0; start < limit; start += 1) {
    if (hasPlausiblePatternHeader(image, start, leaderOnly)) {
      starts.push(start);
    }
  }
  return starts;
}

function u32ToBytes(value: number): Uint8Array {
  const buf = new Uint8Array(4);
  const view = new DataView(buf.buffer);
  view.setUint32(0, value, true); // little-endian
  return buf;
}

function u16ToBytes(value: number): Uint8Array {
  const buf = new Uint8Array(2);
  const view = new DataView(buf.buffer);
  view.setUint16(0, value, true); // little-endian
  return buf;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function replaceRangeBytes(
  source: Uint8Array,
  start: number,
  end: number,
  replacement: Uint8Array,
): Uint8Array {
  const out = new Uint8Array(
    source.length - (end - start) + replacement.length,
  );
  out.set(source.subarray(0, start), 0);
  out.set(replacement, start);
  out.set(source.subarray(end), start + replacement.length);
  return out;
}

function patternPayload(pattern: ArrangementPatternInput): {
  notes: PatternNoteInput[];
  steps?: number;
} {
  if (Array.isArray(pattern)) {
    return { notes: pattern };
  }
  let steps = pattern.steps;
  if (steps === undefined && pattern.bars !== undefined) {
    steps = pattern.bars * 16;
  }
  return { notes: pattern.notes ?? [], steps };
}

/** Offset of the pitch bend, mod wheel and aftertouch lists after the notes. */
function performanceOffset(image: Uint8Array, start: number): number {
  const count = start + OFF_NOTE_COUNT;
  return count + 1 + image[count] * NOTE_SIZE;
}

/** Bytes of keyframes in those three count-prefixed lists. */
function performanceSize(image: Uint8Array, start: number): number {
  let offset = performanceOffset(image, start);
  let size = 0;
  for (let lane = 0; lane < PERFORMANCE_LANES; lane++) {
    const bytes = image[offset] * PERFORMANCE_FRAME_SIZE;
    size += bytes;
    offset += 1 + bytes;
  }
  return size;
}

/** Length of the struct at `start` with its notes and performance keyframes. */
function structLength(image: Uint8Array, start: number): number {
  return (
    TRACK_STRIDE +
    image[start + OFF_NOTE_COUNT] * NOTE_SIZE +
    performanceSize(image, start)
  );
}

function structAt(image: Uint8Array, start: number): Uint8Array {
  return image.slice(start, start + structLength(image, start));
}

/** A copy of a track or pattern struct with its notes taken out. */
function structWithoutNotes(struct: Uint8Array): Uint8Array {
  const out = replaceRangeBytes(
    struct,
    OFF_NOTE_COUNT + 1,
    performanceOffset(struct, 0),
    new Uint8Array(),
  );
  out[OFF_NOTE_COUNT] = 0;
  return out;
}

/** A copy with neither notes nor recorded bends, wheel moves or aftertouch. */
export function structWithoutPerformance(struct: Uint8Array): Uint8Array {
  const out = structWithoutNotes(struct);
  const start = OFF_NOTE_COUNT + 1;
  return replaceRangeBytes(
    out,
    start,
    start + PERFORMANCE_LANES + performanceSize(out, 0),
    new Uint8Array(PERFORMANCE_LANES),
  );
}

/** A pattern with `pattern`'s notes and length, and everything else from `baseStruct`. */
export function patternStruct(
  baseStruct: Uint8Array,
  pattern: ArrangementPatternInput,
): Uint8Array {
  const { notes, steps } = patternPayload(pattern);
  const st = structWithoutNotes(baseStruct);

  if (steps !== undefined) {
    if (steps < 1 || steps > 64) {
      throw new Error("pattern length must be 1..64 steps");
    }
    st[OFF_PATTERN_STEPS] = steps & 0xff;
    st[OFF_PRISTINE] = 0;
    st[OFF_PRISTINE + 1] = 0;
  }

  if (notes.length === 0) {
    return st;
  }

  if (notes.length > MAX_NOTES_PER_PATTERN) {
    throw new Error("pattern note limit exceeded");
  }

  const maxStep = Math.max(...notes.map((note) => note.step));
  const inferredSteps = Math.min(
    64,
    Math.max(16, Math.ceil(maxStep / 16) * 16),
  );
  st[OFF_PATTERN_STEPS] = steps ?? inferredSteps;
  st[OFF_PRISTINE] = 0;
  st[OFF_PRISTINE + 1] = 0;

  const records = new Uint8Array(notes.length * NOTE_SIZE);
  const recordView = new DataView(records.buffer);
  notes.forEach((input, index) => {
    const tickOffset = input.tickOffset ?? input.tick_offset ?? 0;
    const gate = input.gateTicks ?? input.gate_ticks ?? 240;
    const tick = (input.step - 1) * STEP_TICKS + tickOffset;
    const offset = index * NOTE_SIZE;
    recordView.setUint32(offset, Math.max(0, Math.round(tick)), true);
    recordView.setUint32(offset + 4, Math.max(1, Math.round(gate)), true);
    records[offset + 8] =
      Math.max(0, Math.min(127, Math.round(input.note))) & 0x7f;
    records[offset + 9] =
      Math.max(0, Math.min(127, Math.round(input.velocity ?? 100))) & 0x7f;
    records[offset + 10] = 0;
    records[offset + 11] = 0;
  });

  st[OFF_NOTE_COUNT] = notes.length;
  return replaceRangeBytes(st, OFF_NOTE_COUNT + 1, OFF_NOTE_COUNT + 1, records);
}

export function leaderStartsFromImage(image: Uint8Array): number[] {
  const scanned = scanPatternHeaders(image, true);
  if (scanned.length === TRACK_COUNT) {
    return scanned;
  }

  const leaders: number[] = [];
  let pos = TRACK_BASE0;
  for (let i = 0; i < TRACK_COUNT; i++) {
    if (pos < 0 || pos + TRACK_STRIDE > image.length) {
      return [];
    }
    leaders.push(pos);
    let patternCount = image[pos];
    if (patternCount < 1 || patternCount > 16) {
      patternCount = 1;
    }
    if (pos + OFF_NOTE_COUNT >= image.length) {
      return [];
    }
    let noteCount = image[pos + OFF_NOTE_COUNT];
    if (noteCount > 120) {
      return [];
    }
    pos += structLength(image, pos);
    for (let pattern = 1; pattern < patternCount; pattern++) {
      const cloneStart = pos - 1;
      if (cloneStart + OFF_NOTE_COUNT >= image.length) {
        return [];
      }
      noteCount = image[cloneStart + OFF_NOTE_COUNT];
      if (noteCount > 120) {
        return [];
      }
      pos = cloneStart + structLength(image, cloneStart);
    }
  }
  return leaders;
}

export function patternStartsFromImage(image: Uint8Array): number[][] {
  const leaders = leaderStartsFromImage(image);
  if (leaders.length === TRACK_COUNT) {
    const physicalStarts = scanPatternHeaders(image, false);
    return leaders.map((leader, index) => {
      const nextLeader = leaders[index + 1] ?? image.length;
      const starts = physicalStarts.filter(
        (start) => start >= leader && start < nextLeader,
      );
      return starts.length > 0 ? starts : [leader];
    });
  }

  const trackPatterns: number[][] = [];
  let pos = TRACK_BASE0;
  for (let i = 0; i < TRACK_COUNT; i++) {
    const patternStarts: number[] = [];
    if (pos < 0 || pos + TRACK_STRIDE > image.length) {
      return trackPatterns;
    }
    let patternCount = image[pos];
    if (patternCount < 1 || patternCount > 16) {
      patternCount = 1;
    }
    patternStarts.push(pos);
    if (pos + OFF_NOTE_COUNT >= image.length) {
      return trackPatterns;
    }
    let noteCount = image[pos + OFF_NOTE_COUNT];
    if (noteCount > 120) {
      return trackPatterns;
    }
    pos += structLength(image, pos);
    for (let pattern = 1; pattern < patternCount; pattern++) {
      const cloneStart = pos - 1;
      if (cloneStart + OFF_NOTE_COUNT >= image.length) {
        return trackPatterns;
      }
      patternStarts.push(cloneStart);
      noteCount = image[cloneStart + OFF_NOTE_COUNT];
      if (noteCount > 120) {
        return trackPatterns;
      }
      pos = cloneStart + structLength(image, cloneStart);
    }
    trackPatterns.push(patternStarts);
  }
  return trackPatterns;
}

export function trackDataEndFromImage(image: Uint8Array): number | null {
  let pos = TRACK_BASE0;
  for (let i = 0; i < TRACK_COUNT; i++) {
    if (pos < 0 || pos + TRACK_STRIDE > image.length) {
      return null;
    }
    let patternCount = image[pos];
    if (patternCount < 1 || patternCount > 16) {
      patternCount = 1;
    }
    if (pos + OFF_NOTE_COUNT >= image.length) {
      return null;
    }
    let noteCount = image[pos + OFF_NOTE_COUNT];
    if (noteCount > 120) {
      return null;
    }
    pos += structLength(image, pos);
    for (let pattern = 1; pattern < patternCount; pattern++) {
      const cloneStart = pos - 1;
      if (cloneStart + OFF_NOTE_COUNT >= image.length) {
        return null;
      }
      noteCount = image[cloneStart + OFF_NOTE_COUNT];
      if (noteCount > 120) {
        return null;
      }
      pos = cloneStart + structLength(image, cloneStart);
    }
  }
  return pos;
}

export function buildArrangementFromBytes(
  baselineBytes: Uint8Array,
  trackPatterns: TrackPatternMap,
  trackTemplates: TrackTemplateMap = {},
  trackStructTemplates: Record<number, Uint8Array> = {},
): Uint8Array {
  const { header, image: base } = decodeProject(baselineBytes);
  const starts = leaderStartsFromImage(base);
  if (starts.length !== TRACK_COUNT) {
    throw new Error("could not locate baseline track structs");
  }

  const tailStart = trackDataEndFromImage(base);
  if (tailStart === null) {
    throw new Error("could not locate the end of the baseline tracks");
  }
  const parts: Uint8Array[] = [base.slice(0, starts[0])];

  for (let track = 1; track <= TRACK_COUNT; track++) {
    const templateTrack = trackTemplates[track] ?? track;
    if (templateTrack < 1 || templateTrack > TRACK_COUNT) {
      throw new Error(`invalid template track ${templateTrack} for T${track}`);
    }
    const templateStart = starts[templateTrack - 1];
    const suppliedStruct = trackStructTemplates[track];
    if (suppliedStruct && suppliedStruct.length !== TRACK_STRIDE) {
      throw new Error(
        `invalid raw track template length ${suppliedStruct.length} for T${track}`,
      );
    }
    const baseStruct =
      suppliedStruct ?? structWithoutPerformance(structAt(base, templateStart));
    const tail =
      track === TRACK_COUNT ? base.subarray(tailStart) : new Uint8Array();
    const patterns = trackPatterns[track];

    if (!patterns || patterns.length === 0) {
      parts.push(concatBytes([baseStruct, tail]));
      continue;
    }

    if (patterns.length > MAX_PATTERNS_PER_TRACK) {
      throw new Error(
        `OP-XY tracks support at most ${MAX_PATTERNS_PER_TRACK} patterns`,
      );
    }

    const structs = patterns.map((pattern) =>
      patternStruct(baseStruct, pattern),
    );
    const leader = new Uint8Array(structs[0]);
    leader[0] = patterns.length;
    const clones = structs.slice(1).map((st) => st.subarray(1));
    parts.push(concatBytes([leader, ...clones, tail]));
  }

  return encodeProject(header, concatBytes(parts));
}

/** Extract the pristine leader struct used as a byte-authoritative sound donor. */
export function trackStructTemplateFromBytes(
  projectBytes: Uint8Array,
  track: number = 1,
): Uint8Array {
  if (track < 1 || track > TRACK_COUNT) {
    throw new Error("track template source must be 1..16");
  }
  const { image } = decodeProject(projectBytes);
  const starts = leaderStartsFromImage(image);
  if (starts.length !== TRACK_COUNT) {
    throw new Error("could not locate donor track structs");
  }
  return structWithoutPerformance(structAt(image, starts[track - 1]));
}

// Basic implementation of the ImageProject functionality
export class ImageProject {
  public header: Uint8Array;
  public image: Uint8Array;
  private starts: number[] = [];
  private patternStarts: number[][] = [];
  private sceneSlot0 = SCENE_SLOT0;

  constructor(header: Uint8Array, image: Uint8Array) {
    this.header = header;
    this.image = image;
    this.rescan();
  }

  static fromBytes(data: Uint8Array): ImageProject {
    const { header, image } = decodeProject(data);
    return new ImageProject(header, image);
  }

  private rescan(): void {
    const starts = leaderStartsFromImage(this.image);
    if (starts.length > 0) {
      this.starts = starts;
      this.sceneSlot0 = Math.max(0, starts[0] - TRACK_TO_SCENE_SLOT_DELTA);
    } else {
      this.starts = [];
      this.sceneSlot0 = SCENE_SLOT0;
    }

    const pStarts = patternStartsFromImage(this.image);
    if (pStarts.length > 0) {
      this.patternStarts = pStarts;
    } else {
      this.patternStarts = [];
    }
  }

  public trackStart(track: number): number {
    return this.starts[track - 1];
  }

  public trackPatternStart(track: number, patternIndex: number): number {
    const patternsForTrack = this.patternStarts[track - 1];
    if (!patternsForTrack || patternIndex >= patternsForTrack.length) {
      throw new Error(`Pattern ${patternIndex} not found on track ${track}`);
    }
    return patternsForTrack[patternIndex];
  }

  public getPatternCount(track: number): number {
    const patternsForTrack = this.patternStarts[track - 1];
    return patternsForTrack ? patternsForTrack.length : 0;
  }

  /** Every pattern struct on a track, notes included, in pattern order. */
  public getPatternStructs(track: number): Uint8Array[] {
    return Array.from({ length: this.getPatternCount(track) }, (_, index) => {
      const struct = structAt(this.image, this.trackPatternStart(track, index));
      // Byte 0 holds the leader's pattern count. Later patterns don't store
      // it: there it is the previous struct's last byte.
      struct[0] = 0;
      return struct;
    });
  }

  /** Replaces the patterns of all 16 tracks, leaving the rest of the project. */
  public setPatternStructs(tracks: Uint8Array[][]): void {
    const end = trackDataEndFromImage(this.image);
    if (end === null || tracks.length !== TRACK_COUNT) {
      throw new Error("could not locate project track structs");
    }
    const parts: Uint8Array[] = [this.image.slice(0, this.trackStart(1))];
    for (const structs of tracks) {
      if (structs.length < 1 || structs.length > MAX_PATTERNS_PER_TRACK) {
        throw new Error(
          `OP-XY tracks hold 1 to ${MAX_PATTERNS_PER_TRACK} patterns`,
        );
      }
      const leader = new Uint8Array(structs[0]);
      leader[0] = structs.length;
      parts.push(leader, ...structs.slice(1).map((st) => st.subarray(1)));
    }
    parts.push(this.image.slice(end));
    this.image = concatBytes(parts);
    this.rescan();
  }

  public markEdited(track: number): void {
    const s = this.trackStart(track);
    this.image.set([0x00, 0x00], s + OFF_PRISTINE);
  }

  public markPatternEdited(track: number, patternIndex: number = 0): void {
    const s = this.trackPatternStart(track, patternIndex);
    this.image.set([0x00, 0x00], s + OFF_PRISTINE);
  }

  public getTempo(): number {
    const view = new DataView(this.image.buffer);
    return view.getUint16(GLOBAL_TEMPO, true) / 10.0;
  }

  public setTempo(bpm: number): void {
    const view = new DataView(this.image.buffer);
    view.setUint16(GLOBAL_TEMPO, Math.round(bpm * 10), true);
  }

  /** Configure the device's project MIDI input channel for an instrument track. */
  public setMidiChannel(track: number, channel: number | null): void {
    if (track < 1 || track > 8) {
      throw new Error("MIDI channel track must be 1..8");
    }
    if (channel !== null && (channel < 1 || channel > 16)) {
      throw new Error("MIDI channel must be 1..16 or null");
    }
    this.image[GLOBAL_MIDI_CHANNEL + track - 1] =
      channel === null ? 0xff : channel - 1;
  }

  public getSceneLengthMode(): number {
    return this.image[GLOBAL_SCENE_LENGTH];
  }

  public setSceneLengthMode(mode: number): void {
    if (mode !== 0 && mode !== 1 && mode !== 2) {
      throw new Error(
        "scene length mode must be 0=longest, 1=shortest, 2=time signature",
      );
    }
    this.image[GLOBAL_SCENE_LENGTH] = mode;
  }

  public getTimeSignatureRaw(): number {
    return this.image[GLOBAL_TIME_SIGNATURE];
  }

  public setTimeSignature(raw: number): void {
    if (raw < 0x10 || raw > 0x15) {
      throw new Error("time signature raw enum must be 0x10..0x15");
    }
    this.image[GLOBAL_TIME_SIGNATURE] = raw;
  }

  public getPatternSteps(track: number, patternIndex: number = 0): number {
    const s = this.trackPatternStart(track, patternIndex);
    return this.image[s + OFF_PATTERN_STEPS];
  }

  public setPatternSteps(
    track: number,
    steps: number,
    patternIndex: number = 0,
  ): void {
    if (steps < 1 || steps > 64) {
      throw new Error("pattern length must be 1..64 steps");
    }
    const s = this.trackPatternStart(track, patternIndex);
    this.image[s + OFF_PATTERN_STEPS] = steps & 0xff;
    this.markPatternEdited(track, patternIndex);
  }

  public getTrackScaleRaw(track: number, patternIndex: number = 0): number {
    const s = this.trackPatternStart(track, patternIndex);
    return this.image[s + OFF_SCALE];
  }

  public setTrackScaleRaw(
    track: number,
    raw: number,
    patternIndex: number = 0,
  ): void {
    if (raw < 0 || raw > 0xff) {
      throw new Error("track scale raw value must be 0..255");
    }
    const s = this.trackPatternStart(track, patternIndex);
    this.image[s + OFF_SCALE] = raw & 0xff;
    this.markPatternEdited(track, patternIndex);
  }

  public getPatternMetadata(
    track: number,
    patternIndex: number = 0,
  ): PatternMetadata {
    return {
      patternIndex,
      steps: this.getPatternSteps(track, patternIndex),
      scaleRaw: this.getTrackScaleRaw(track, patternIndex),
      noteCount: this.noteCount(track, patternIndex),
    };
  }

  public noteCount(track: number, patternIndex: number = 0): number {
    return this.image[
      this.trackPatternStart(track, patternIndex) + OFF_NOTE_COUNT
    ];
  }

  public getPresetPath(track: number, patternIndex: number = 0): string {
    const s = this.trackPatternStart(track, patternIndex);
    const raw = this.image.subarray(
      s + OFF_PRESET_PATH,
      s + OFF_PRESET_PATH + PRESET_PATH_MAX,
    );
    const end = raw.indexOf(0);
    const len = end < 0 ? raw.length : end;
    return new TextDecoder("latin1").decode(raw.subarray(0, len)).trim();
  }

  public getEngineId(track: number, patternIndex: number = 0): number {
    const s = this.trackPatternStart(track, patternIndex);
    return this.image[s + OFF_ENGINE];
  }

  public setPatternPresetStruct(
    track: number,
    patternIndex: number,
    donorStruct: Uint8Array,
  ): void {
    if (donorStruct.length !== TRACK_STRIDE) {
      throw new Error(`invalid donor struct length ${donorStruct.length}`);
    }
    const s = this.trackPatternStart(track, patternIndex);
    // 0x13..0x02a0: engine ID + low preset parameters
    this.image.set(donorStruct.subarray(0x13, 0x02a0), s + 0x13);
    // 0x3457..0x456f: preset params, sample slots, preset path string at 0x453f
    this.image.set(donorStruct.subarray(0x3457, 0x456f), s + 0x3457);
    if (this.noteCount(track, patternIndex) === 0) {
      this.image.set(donorStruct.subarray(0x4570, TRACK_STRIDE), s + 0x4570);
    }
    this.markPatternEdited(track, patternIndex);
  }

  public setTrackPresetStruct(track: number, donorStruct: Uint8Array): void {
    const count = this.getPatternCount(track);
    for (let p = 0; p < count; p++) {
      this.setPatternPresetStruct(track, p, donorStruct);
    }
  }

  public setTrackSamplePath(
    track: number,
    samplePath: string,
    isDrum: boolean = false,
  ): void {
    const count = this.getPatternCount(track);
    for (let p = 0; p < count; p++) {
      const s = this.trackPatternStart(track, p);
      this.image[s + OFF_ENGINE] = isDrum ? 0x03 : 0x02;
      const encoded = new TextEncoder().encode(samplePath);
      const writeLen = Math.min(encoded.length, PRESET_PATH_MAX - 1);
      this.image.fill(
        0,
        s + OFF_PRESET_PATH,
        s + OFF_PRESET_PATH + PRESET_PATH_MAX,
      );
      this.image.set(encoded.subarray(0, writeLen), s + OFF_PRESET_PATH);
      this.markPatternEdited(track, p);
    }
  }

  public addNote(
    track: number,
    {
      step,
      tick,
      note,
      velocity = 100,
      gate = 240,
      flags0 = 0,
      flags1 = 0,
      patternIndex = 0,
    }: {
      step?: number;
      tick?: number;
      note: number;
      velocity?: number;
      gate?: number;
      flags0?: number;
      flags1?: number;
      patternIndex?: number;
    },
  ): void {
    if (tick === undefined) {
      if (step === undefined) {
        throw new Error("need step or tick");
      }
      tick = (step - 1) * STEP_TICKS;
    }

    const s = this.trackPatternStart(track, patternIndex);
    const cpos = s + OFF_NOTE_COUNT;
    const count = this.image[cpos];
    if (count >= 120) {
      throw new Error("pattern note limit reached");
    }

    const tickBytes = u32ToBytes(tick);
    const gateBytes = u32ToBytes(gate);
    const rec = new Uint8Array([
      ...tickBytes,
      ...gateBytes,
      note & 0x7f,
      velocity & 0x7f,
      flags0 & 0xff,
      flags1 & 0xff,
    ]);

    const insertAt = cpos + 1 + count * NOTE_SIZE;

    // Splice array
    const newImage = new Uint8Array(this.image.length + rec.length);
    newImage.set(this.image.subarray(0, insertAt), 0);
    newImage.set(rec, insertAt);
    newImage.set(this.image.subarray(insertAt), insertAt + rec.length);

    this.image = newImage;
    this.image[cpos] = count + 1;

    this.markEdited(track);
    this.rescan();
  }

  private noteOffset(
    track: number,
    patternIndex: number,
    noteIndex: number,
  ): number {
    const s = this.trackPatternStart(track, patternIndex);
    const cpos = s + OFF_NOTE_COUNT;
    const count = this.image[cpos];
    if (noteIndex < 0 || noteIndex >= count) {
      throw new Error(
        `note ${noteIndex} not found on track ${track} pattern ${patternIndex}`,
      );
    }
    return cpos + 1 + noteIndex * NOTE_SIZE;
  }

  public getNotes(track: number, patternIndex: number = 0): RawNoteRecord[] {
    const s = this.trackPatternStart(track, patternIndex);
    const cpos = s + OFF_NOTE_COUNT;
    const count = this.image[cpos];
    const notes: RawNoteRecord[] = [];

    const view = new DataView(this.image.buffer);

    for (let i = 0; i < count; i++) {
      const offset = cpos + 1 + i * NOTE_SIZE;
      const tick = view.getUint32(offset, true);
      const gate = view.getUint32(offset + 4, true);
      const note = this.image[offset + 8];
      const velocity = this.image[offset + 9];
      const flags0 = this.image[offset + 10];
      const flags1 = this.image[offset + 11];
      notes.push({
        id: `t${track - 1}:p${patternIndex}:n${i}`,
        index: i,
        tick,
        gate,
        note,
        velocity,
        flags0,
        flags1,
      });
    }

    return notes;
  }

  public updateNote(
    track: number,
    patternIndex: number,
    noteIndex: number,
    patch: Partial<Pick<RawNoteRecord, "tick" | "gate" | "note" | "velocity">>,
  ): void {
    const offset = this.noteOffset(track, patternIndex, noteIndex);
    const view = new DataView(this.image.buffer);
    if (patch.tick !== undefined) {
      view.setUint32(offset, Math.max(0, Math.round(patch.tick)), true);
    }
    if (patch.gate !== undefined) {
      view.setUint32(offset + 4, Math.max(1, Math.round(patch.gate)), true);
    }
    if (patch.note !== undefined) {
      this.image[offset + 8] =
        Math.max(0, Math.min(127, Math.round(patch.note))) & 0x7f;
    }
    if (patch.velocity !== undefined) {
      this.image[offset + 9] =
        Math.max(0, Math.min(127, Math.round(patch.velocity))) & 0x7f;
    }
    this.markPatternEdited(track, patternIndex);
  }

  public deleteNote(
    track: number,
    patternIndex: number,
    noteIndex: number,
  ): void {
    const s = this.trackPatternStart(track, patternIndex);
    const cpos = s + OFF_NOTE_COUNT;
    const count = this.image[cpos];
    if (noteIndex < 0 || noteIndex >= count) {
      throw new Error(
        `note ${noteIndex} not found on track ${track} pattern ${patternIndex}`,
      );
    }

    const removeAt = cpos + 1 + noteIndex * NOTE_SIZE;
    const newImage = new Uint8Array(this.image.length - NOTE_SIZE);
    newImage.set(this.image.subarray(0, removeAt), 0);
    newImage.set(this.image.subarray(removeAt + NOTE_SIZE), removeAt);
    this.image = newImage;
    this.image[cpos] = count - 1;
    this.markPatternEdited(track, patternIndex);
    this.rescan();
  }

  public rotatePatternSteps(
    track: number,
    steps: number,
    patternIndex: number = 0,
  ): void {
    if (!Number.isInteger(steps)) {
      throw new Error("rotation steps must be an integer");
    }
    const s = this.trackPatternStart(track, patternIndex);
    const activeSteps = this.image[s + OFF_PATTERN_STEPS];
    if (activeSteps < 1 || activeSteps > 64) {
      throw new Error("pattern length must be 1..64 steps");
    }
    const shift = ((steps % activeSteps) + activeSteps) % activeSteps;
    if (shift === 0) return;

    const patternTicks = activeSteps * STEP_TICKS;
    const notes = this.getNotes(track, patternIndex)
      .map((note) => ({
        ...note,
        tick: (note.tick + steps * STEP_TICKS) % patternTicks,
      }))
      .map((note) => ({
        ...note,
        tick: note.tick < 0 ? note.tick + patternTicks : note.tick,
      }))
      .sort((a, b) => a.tick - b.tick);
    const noteStart = s + OFF_NOTE_COUNT + 1;
    const view = new DataView(this.image.buffer);
    notes.forEach((note, index) => {
      const offset = noteStart + index * NOTE_SIZE;
      view.setUint32(offset, note.tick, true);
      view.setUint32(offset + 4, note.gate, true);
      this.image[offset + 8] = note.note;
      this.image[offset + 9] = note.velocity;
      this.image[offset + 10] = note.flags0;
      this.image[offset + 11] = note.flags1;
    });

    const rotateRows = (relative: number, rowSize: number) => {
      const begin = s + relative;
      const rows = Array.from({ length: activeSteps }, (_, index) =>
        this.image.slice(
          begin + index * rowSize,
          begin + (index + 1) * rowSize,
        ),
      );
      const rotated = [...rows.slice(-shift), ...rows.slice(0, -shift)];
      rotated.forEach((row, index) =>
        this.image.set(row, begin + index * rowSize),
      );
    };

    rotateRows(OFF_PLOCK_VALUES, PLOCK_VALUE_ROW_SIZE);
    rotateRows(OFF_PLOCK_STEP_FLAGS, PLOCK_STEP_FLAG_ROW_SIZE);
    rotateRows(OFF_STEP_COMPONENTS, STEP_COMPONENT_ROW_SIZE);
    this.markPatternEdited(track, patternIndex);
  }

  // --- scenes (arrangement) ---
  public getScenePattern(sceneIndex: number, trackIndex: number): number {
    const slot = this.sceneSlot0 + sceneIndex * SCENE_SLOT_SIZE;
    return this.image[slot + trackIndex - 1]; // Tracks are 1-indexed for the API but 0-indexed in array here
  }

  public setScenePattern(
    sceneIndex: number,
    trackIndex: number,
    patternIndex: number,
  ): void {
    const slot = this.sceneSlot0 + sceneIndex * SCENE_SLOT_SIZE;
    this.image[slot + trackIndex - 1] = clampPatternIndex(patternIndex);
    this.image[slot + 32] = 1; // flag
  }

  public getSceneMute(sceneIndex: number, trackIndex: number): boolean {
    const slot = this.sceneSlot0 + sceneIndex * SCENE_SLOT_SIZE;
    return this.image[slot + 16 + trackIndex - 1] !== 0;
  }

  public setSceneMute(
    sceneIndex: number,
    trackIndex: number,
    muted: boolean,
  ): void {
    const slot = this.sceneSlot0 + sceneIndex * SCENE_SLOT_SIZE;
    this.image[slot + 16 + trackIndex - 1] = muted ? SCENE_MUTE_VALUE : 0;
    this.image[slot + 32] = 1;
  }

  public getScenePresent(sceneIndex: number): boolean {
    const slot = this.sceneSlot0 + sceneIndex * SCENE_SLOT_SIZE;
    return this.image[slot + 32] !== 0;
  }

  public setScenePresent(sceneIndex: number, present: boolean): void {
    const slot = this.sceneSlot0 + sceneIndex * SCENE_SLOT_SIZE;
    this.image[slot + 32] = present ? 1 : 0;
  }

  public getSceneRow(sceneIndex: number): {
    patterns: number[];
    mutes: boolean[];
    present: boolean;
  } {
    return {
      patterns: Array.from({ length: TRACK_COUNT }, (_, i) =>
        this.getScenePattern(sceneIndex, i + 1),
      ),
      mutes: Array.from({ length: TRACK_COUNT }, (_, i) =>
        this.getSceneMute(sceneIndex, i + 1),
      ),
      present: this.getScenePresent(sceneIndex),
    };
  }

  public setSceneRow(
    sceneIndex: number,
    patterns: number[],
    mutes: boolean[],
  ): void {
    const slot = this.sceneSlot0 + sceneIndex * SCENE_SLOT_SIZE;
    for (let i = 0; i < TRACK_COUNT; i++) {
      this.image[slot + i] = clampPatternIndex(patterns[i] ?? 0);
      this.image[slot + 16 + i] = mutes[i] ? SCENE_MUTE_VALUE : 0;
    }
    this.image[slot + 32] = 1;
  }

  public duplicateScene(
    sourceSceneIndex: number,
    targetSceneIndex: number,
  ): void {
    const source = this.sceneSlot0 + sourceSceneIndex * SCENE_SLOT_SIZE;
    const target = this.sceneSlot0 + targetSceneIndex * SCENE_SLOT_SIZE;
    this.image.set(
      this.image.subarray(source, source + SCENE_SLOT_SIZE),
      target,
    );
    this.image[target + 32] = 1;
  }

  public resetScene(sceneIndex: number): void {
    this.setSceneRow(
      sceneIndex,
      Array(TRACK_COUNT).fill(0),
      Array(TRACK_COUNT).fill(false),
    );
  }

  private footerStart(): number {
    const end = trackDataEndFromImage(this.image);
    if (end !== null && end >= 0 && end < this.image.length) {
      return end;
    }
    return Math.max(
      0,
      this.image.length - SONG_FOOTER_SLOTS * SONG_DEFAULT_SLOT_SIZE,
    );
  }

  private songSlotLengthAt(offset: number): number {
    const count = this.image[offset];
    if (count > SONG_MAX_CHAIN || offset + 1 + count + 2 > this.image.length) {
      return SONG_DEFAULT_SLOT_SIZE;
    }
    return 1 + count + 2;
  }

  private songSlotOffset(songIndex: number): number | null {
    if (songIndex < 0 || songIndex >= SONG_FOOTER_SLOTS) return null;
    let offset = this.footerStart();
    for (let index = 0; index < songIndex; index += 1) {
      const length = this.songSlotLengthAt(offset);
      if (offset + length > this.image.length) return null;
      offset += length;
    }
    return offset < this.image.length ? offset : null;
  }

  public getSongChain(songIndex: number = 0): SongChain {
    const start = this.songSlotOffset(songIndex);
    if (start === null) {
      return {
        index: songIndex,
        sceneChain: [],
        loop: false,
        supported: false,
      };
    }
    const count = this.image[start];
    if (count > SONG_MAX_CHAIN || start + 1 + count + 2 > this.image.length) {
      return {
        index: songIndex,
        sceneChain: [],
        loop: false,
        supported: false,
      };
    }
    const sceneChain = Array.from(
      this.image.subarray(start + 1, start + 1 + count),
    );
    const loopRaw = this.image[start + 1 + count];
    return {
      index: songIndex,
      sceneChain,
      loop: loopRaw === 0,
      supported: true,
    };
  }

  public setSongChain(
    songIndex: number,
    sceneChain: number[],
    loop: boolean = true,
  ): void {
    const start = this.songSlotOffset(songIndex);
    if (start === null) {
      throw new Error(`song index must be 0..${SONG_FOOTER_SLOTS - 1}`);
    }
    if (sceneChain.length > SONG_MAX_CHAIN) {
      throw new Error(`song chain cannot exceed ${SONG_MAX_CHAIN} scenes`);
    }
    for (const scene of sceneChain) {
      if (scene < 0 || scene >= SCENE_COUNT) {
        throw new Error("song scene references must be 0..98");
      }
    }

    const oldLength = this.songSlotLengthAt(start);
    const slot = new Uint8Array(1 + sceneChain.length + 2);
    slot[0] = sceneChain.length;
    slot.set(sceneChain, 1);
    slot[1 + sceneChain.length] = loop ? 0 : 1;
    slot[1 + sceneChain.length + 1] = 0;

    const newImage = new Uint8Array(
      this.image.length - oldLength + slot.length,
    );
    newImage.set(this.image.subarray(0, start), 0);
    newImage.set(slot, start);
    newImage.set(this.image.subarray(start + oldLength), start + slot.length);
    this.image = newImage;
    this.rescan();
  }

  public toBytes(): Uint8Array {
    return encodeProject(this.header, this.image);
  }
}
