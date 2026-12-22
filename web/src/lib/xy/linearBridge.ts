import {
  ImageProject,
  MAX_NOTES_PER_PATTERN,
  MAX_PATTERNS_PER_TRACK,
  OFF_SCALE,
  patternStruct,
  SCENE_COUNT,
  SONG_MAX_CHAIN,
  STEP_TICKS,
  structWithoutPerformance,
  TRACK_COUNT,
  type PatternNoteInput,
} from "./image_writer";
import {
  applyEdit,
  buildProjectViewModel,
  type XYProjectViewModel,
} from "./projectViewModel";
import {
  loadPresetStruct,
  OP_XY_FACTORY_PRESET_CATALOG,
  opXyPresetById,
} from "./opXyPresets";
import { decodeTrackScale, WRITABLE_TRACK_SCALE_BYTES } from "./timing";

export type LinearNotePayload = {
  scene: number;
  track: number;
  step: number; // 16th within the scene, from 1
  tick: number; // microTick 0..119
  note: number; // MIDI note 0..127
  velocity: number; // 1..127
  length: number; // duration in 16th steps
};

/** One stretch of Edit's timeline, in song order. */
export type LinearScenePayload = {
  /** The project scene it was loaded from, or null when Edit added it. */
  source: number | null;
  length16ths: number;
  /** 0-based tracks whose notes differ from the loaded scene. */
  changedTracks: number[];
};

export type LinearEditsPayload = {
  tempoBPM?: number;
  scenes: LinearScenePayload[];
  /** `scene` indexes `scenes`. */
  notes: LinearNotePayload[];
};

export type LinearSequencePayload = {
  filename?: string;
  tempoBPM?: number;
  bars?: number;
  sceneCount?: number;
  notes: LinearNotePayload[];
  /** Set when Edit loaded the open song: only its changes are written. */
  scenes?: LinearScenePayload[];
  /** OP-XY preset per track, keyed by 0-based track index (native Edit tab). */
  presetIdsByTrack?: Record<string, string>;
};

export function exportActiveSongData(
  project: XYProjectViewModel | null,
): string {
  if (!project) {
    return JSON.stringify({ error: "No project loaded" });
  }

  const sceneChain =
    project.songs[0]?.sceneChain && project.songs[0].sceneChain.length > 0
      ? project.songs[0].sceneChain
      : [0];

  const payload = {
    fileName: project.fileName,
    tempoBpm: project.tempoBpm,
    sceneChain,
    scenes: project.scenes.map((s) => ({
      index: s.index,
      present: s.present,
      patternByTrack: s.patternByTrack,
      mutedTracks: s.mutedTracks,
      length16ths: s.length16ths,
    })),
    tracks: project.tracks.map((t) => ({
      index: t.index,
      label: t.label,
      patterns: t.patterns.map((p) => ({
        index: p.index,
        bars: p.bars,
        totalSteps: p.totalSteps,
        length16ths: p.effectiveLength16ths,
        // So the native Edit tab can name tracks and pick matching voices.
        presetId: p.presetId,
        presetLabel: p.presetLabel,
        presetCategory: opXyPresetById(p.presetId)?.category ?? null,
        notes: p.notes.map((n) => ({
          note: n.note,
          velocity: n.velocity,
          start16ths: n.start16ths,
          duration16ths: n.duration16ths,
          displayStep: n.displayStep,
          displayTick: n.displayTick,
        })),
      })),
    })),
  };

  return JSON.stringify(payload);
}

/** The factory preset browser, for the native Edit tab's picker. */
export function presetCatalogJSON(): string {
  return JSON.stringify(OP_XY_FACTORY_PRESET_CATALOG);
}

/**
 * Applies the presets the native Edit tab chose to every pattern of their
 * tracks. Presets that can't be applied (unknown, or needing a newer OP-XY OS
 * than the project) are skipped and reported, leaving that track as it was.
 */
export async function applyLinearSequencePresets(
  project: XYProjectViewModel,
  presetIdsByTrack: Record<string, string> | undefined,
  loadStruct: (
    presetId: string,
    targetHeader?: Uint8Array,
  ) => Promise<Uint8Array> = loadPresetStruct,
): Promise<{ project: XYProjectViewModel; skipped: string[] }> {
  const skipped: string[] = [];
  let next = project;
  for (const [key, presetId] of Object.entries(presetIdsByTrack ?? {})) {
    const trackIndex = Number(key);
    if (!Number.isInteger(trackIndex) || trackIndex < 0 || trackIndex >= 8) {
      continue;
    }
    try {
      const donorStruct = await loadStruct(presetId, next.imageProject.header);
      next = applyEdit(next, {
        type: "set-track-preset",
        trackIndex,
        presetId,
        donorStruct,
      });
    } catch (error) {
      console.warn(
        `Skipped preset ${presetId} on track ${trackIndex + 1}`,
        error,
      );
      skipped.push(presetId);
    }
  }
  return { project: next, skipped };
}

const INSTRUMENT_TRACKS = 8;
const BAR_16THS = 16;

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, index) => byte === b[index]);

/** Edit's notes for one track in one scene, as a pattern filling the scene. */
function editedPattern(
  source: Uint8Array,
  notes: LinearNotePayload[],
  length16ths: number,
): Uint8Array {
  // Keep the track's own scale when the scene fits it, so it still reads the
  // same on the OP-XY. Otherwise use the finest scale that fits 64 steps.
  const ownScale = decodeTrackScale(source[OFF_SCALE]);
  const scales = [
    ...(ownScale.factor16ths === null
      ? []
      : [{ raw: ownScale.raw, factor: ownScale.factor16ths }]),
    ...([1, 2, 4, 8, 16] as const).map((factor) => ({
      raw: WRITABLE_TRACK_SCALE_BYTES[`${factor}`],
      factor,
    })),
  ];
  const scale = scales.find(
    ({ factor }) =>
      Number.isInteger(length16ths / factor) && length16ths / factor <= 64,
  );
  if (!scale) {
    throw new Error("A scene is too long to edit as one pattern.");
  }
  const { raw, factor } = scale;

  const patternNotes = notes
    .map((n): PatternNoteInput => {
      const start16ths = n.step - 1 + (n.tick || 0) / 120;
      return {
        step: 1,
        tickOffset: Math.round((start16ths / factor) * STEP_TICKS),
        gateTicks: Math.max(1, Math.round((n.length / factor) * STEP_TICKS)),
        note: n.note,
        velocity: n.velocity,
      };
    })
    .sort((a, b) => (a.tickOffset ?? 0) - (b.tickOffset ?? 0));
  const struct = patternStruct(source, {
    steps: length16ths / factor,
    notes: patternNotes,
  });
  struct[OFF_SCALE] = raw;
  return struct;
}

/**
 * Writes Edit's changes into the open song. Only the patterns Edit changed are
 * written. Everything else keeps its bytes: other patterns and scenes, muted
 * parts, tracks 9 to 16, short loops and parameter locks. Throws, leaving
 * `project` as it was, when the changes don't fit an OP-XY project.
 */
export function applyLinearSequenceEdits(
  project: XYProjectViewModel,
  payload: LinearEditsPayload,
  fileName: string = project.fileName,
): XYProjectViewModel {
  const image = new ImageProject(
    project.imageProject.header.slice(),
    project.imageProject.image.slice(),
  );
  const notesByPart = new Map<string, LinearNotePayload[]>();
  for (const n of payload.notes) {
    const key = `${n.scene}:${n.track}`;
    const part = notesByPart.get(key);
    if (part) part.push(n);
    else notesByPart.set(key, [n]);
  }

  const structs = Array.from({ length: TRACK_COUNT }, (_, t) =>
    image.getPatternStructs(t + 1),
  );
  const rows = Array.from({ length: SCENE_COUNT }, (_, s) =>
    image.getSceneRow(s),
  );

  // How often each scene is played, counting every song.
  // Songs nobody has set up play just the first scene, so they don't count.
  const otherChains = project.songs
    .slice(1)
    .filter((s) => s.sceneChain.join() !== "0")
    .flatMap((s) => s.sceneChain);
  const plays = new Map<number, number>();
  for (const s of [...otherChains, ...payload.scenes.map((s) => s.source)]) {
    if (s !== null) plays.set(s, (plays.get(s) ?? 0) + 1);
  }
  const taken = new Set<number>([0, ...plays.keys()]);
  rows.forEach((row, s) => row.present && taken.add(s));

  // How many scenes use each pattern.
  const uses = structs.map((list) => list.map(() => 0));
  const countRow = (row: { patterns: number[] }) =>
    row.patterns.forEach((p, t) => {
      if (p < uses[t].length) uses[t][p] += 1;
    });
  taken.forEach((s) => countRow(rows[s]));

  /** Puts `struct` in a pattern slot nothing else plays; returns the slot. */
  const storePattern = (t: number, current: number, struct: Uint8Array) => {
    uses[t][current] -= 1;
    let slot = structs[t].findIndex((other) => sameBytes(other, struct));
    if (slot < 0 && uses[t][current] === 0) slot = current;
    if (slot < 0) slot = structs[t].length;
    if (slot >= MAX_PATTERNS_PER_TRACK) {
      throw new Error(
        `Track ${t + 1} needs more than the ${MAX_PATTERNS_PER_TRACK} patterns an OP-XY track holds.`,
      );
    }
    structs[t][slot] = struct;
    uses[t][slot] = (uses[t][slot] ?? 0) + 1;
    return slot;
  };

  const chain: number[] = [];
  let start16ths = 0;
  let previousScene = 0;
  payload.scenes.forEach((edit, index) => {
    const changed =
      edit.source === null
        ? Array.from({ length: INSTRUMENT_TRACKS }, (_, t) => t)
        : edit.changedTracks;
    let target = edit.source ?? -1;

    if (
      edit.source === null ||
      (changed.length > 0 && plays.get(target)! > 1)
    ) {
      // Added in Edit, or played elsewhere too: it needs a scene of its own.
      const from = edit.source ?? previousScene;
      if (edit.source !== null) plays.set(target, plays.get(target)! - 1);
      target = rows.findIndex((_, s) => !taken.has(s));
      if (target < 0) {
        throw new Error(`An OP-XY project holds ${SCENE_COUNT} scenes.`);
      }
      taken.add(target);
      rows[target] = {
        patterns: [...rows[from].patterns],
        mutes: [...rows[from].mutes],
        present: true,
      };
      countRow(rows[target]);
    }

    const row = rows[target];
    for (const t of changed) {
      const notes = notesByPart.get(`${index}:${t}`) ?? [];
      if (notes.length > MAX_NOTES_PER_PATTERN) {
        const firstBar = Math.floor(start16ths / BAR_16THS) + 1;
        const lastBar = Math.max(
          firstBar,
          Math.ceil((start16ths + edit.length16ths) / BAR_16THS),
        );
        const bars =
          firstBar === lastBar
            ? `bar ${firstBar}`
            : `bars ${firstBar}–${lastBar}`;
        throw new Error(
          `Track ${t + 1} has ${notes.length} notes in ${bars}. A pattern holds up to ${MAX_NOTES_PER_PATTERN}.`,
        );
      }
      const current = row.patterns[t] < structs[t].length ? row.patterns[t] : 0;
      const source = structs[t][current];
      row.patterns[t] = storePattern(
        t,
        current,
        editedPattern(
          edit.source === null ? structWithoutPerformance(source) : source,
          notes,
          edit.length16ths,
        ),
      );
      if (notes.length > 0) row.mutes[t] = false;
    }
    if (changed.length > 0) image.setSceneRow(target, row.patterns, row.mutes);
    chain.push(target);
    previousScene = target;
    start16ths += edit.length16ths;
  });
  if (chain.length > SONG_MAX_CHAIN) {
    throw new Error(`An OP-XY song plays up to ${SONG_MAX_CHAIN} scenes.`);
  }

  image.setPatternStructs(structs);
  if (
    payload.tempoBPM &&
    Math.abs(payload.tempoBPM - image.getTempo()) >= 0.05
  ) {
    image.setTempo(payload.tempoBPM);
  }
  // A project with no song plays its first scene, so [0] needs no song.
  const oldChain = project.songs[0]?.sceneChain ?? [];
  if (chain.join() !== (oldChain.length ? oldChain : [0]).join()) {
    image.setSongChain(0, chain, project.songs[0]?.loop ?? true);
  }
  return buildProjectViewModel(image, fileName, project, true);
}

/**
 * Replaces the project's whole arrangement with Edit's, in 4-bar scenes. For
 * notes that didn't come from the open song; its sounds are kept.
 */
export function buildLinearSequenceProject(
  baselineBytes: Uint8Array,
  payload: LinearSequencePayload,
  fileName: string = "PianoRoll.xy",
): XYProjectViewModel {
  const image = ImageProject.fromBytes(baselineBytes);
  const present = Array.from({ length: SCENE_COUNT }, (_, s) =>
    image.getScenePresent(s),
  );
  image.setPatternStructs(
    Array.from({ length: TRACK_COUNT }, (_, t) => [
      patternStruct(
        structWithoutPerformance(image.getPatternStructs(t + 1)[0]),
        { steps: 64 },
      ),
    ]),
  );
  present.forEach((isPresent, s) => {
    if (!isPresent) return;
    image.resetScene(s);
    image.setScenePresent(s, s === 0);
  });
  image.setSongChain(0, [0]);

  const scenes = Array.from(
    { length: Math.max(1, payload.sceneCount ?? 1) },
    (_, index): LinearScenePayload => ({
      source: index === 0 ? 0 : null,
      length16ths: 64,
      changedTracks: Array.from({ length: INSTRUMENT_TRACKS }, (_, t) => t),
    }),
  );
  return applyLinearSequenceEdits(
    buildProjectViewModel(image, fileName),
    { tempoBPM: payload.tempoBPM, scenes, notes: payload.notes ?? [] },
    fileName,
  );
}
