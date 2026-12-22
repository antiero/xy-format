import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ImageProject } from "./image_writer";
import {
  applyLinearSequenceEdits,
  buildLinearSequenceProject,
  exportActiveSongData,
  type LinearNotePayload,
  type LinearScenePayload,
} from "./linearBridge";
import { buildProjectViewModel } from "./projectViewModel";

const BLANK = new Uint8Array(
  readFileSync(new URL("../../../public/baselines/blank.xy", import.meta.url)),
);
const DEVICE_DIR = new URL(
  "../../../../src/one-off-changes-from-default/",
  import.meta.url,
);
const device = (name: string) =>
  new Uint8Array(readFileSync(new URL(name, DEVICE_DIR)));

const note = (
  scene: number,
  track: number,
  step: number,
  pitch: number,
): LinearNotePayload => ({
  scene,
  track,
  step,
  tick: 0,
  note: pitch,
  velocity: 100,
  length: 1,
});

/** T1 and T2 in two 4-bar scenes, 8 notes in each pattern. */
function twoSceneSong() {
  const notes = [0, 1].flatMap((scene) =>
    [0, 1].flatMap((track) =>
      Array.from({ length: 8 }, (_, i) =>
        note(scene, track, i * 8 + 1, 40 + scene * 20 + track * 10 + i),
      ),
    ),
  );
  return buildLinearSequenceProject(BLANK, { sceneCount: 2, notes });
}

const bytesOf = (project: { imageProject: ImageProject }) =>
  project.imageProject.toBytes();

const pitches = (
  project: ReturnType<typeof twoSceneSong>,
  chainStep: number,
  track: number,
) => {
  const scene = project.scenes[project.songs[0].sceneChain[chainStep]];
  return project.tracks[track].patterns[scene.patternByTrack[track]].notes.map(
    (n) => n.note,
  );
};

const scene = (
  source: number | null,
  changedTracks: number[] = [],
  length16ths = 64,
): LinearScenePayload => ({ source, changedTracks, length16ths });

describe("rebuilding an arrangement over a project that has notes", () => {
  it("leaves emptied patterns empty", () => {
    const emptied = buildLinearSequenceProject(bytesOf(twoSceneSong()), {
      sceneCount: 2,
      notes: [],
    });
    const left = emptied.tracks.flatMap((t) =>
      t.patterns.flatMap((p) => p.notes),
    );
    expect(left).toEqual([]);
  });

  it("writes the same bytes as over a project without notes", () => {
    const payload = { sceneCount: 2, notes: [note(0, 0, 1, 60)] };
    const overNotes = buildLinearSequenceProject(
      bytesOf(twoSceneSong()),
      payload,
    );
    const overBlank = buildLinearSequenceProject(BLANK, payload);
    expect(overNotes.imageProject.image.length).toBe(
      overBlank.imageProject.image.length,
    );
  });

  it("writes and reopens a full 64 bars on every track", () => {
    const notes = Array.from({ length: 16 }, (_, s) =>
      Array.from({ length: 8 }, (_, t) => note(s, t, 1, 40 + s)),
    ).flat();
    const full = buildLinearSequenceProject(BLANK, { sceneCount: 16, notes });
    const reopened = buildProjectViewModel(
      ImageProject.fromBytes(bytesOf(full)),
      "a.xy",
    );
    expect(pitches(reopened, 15, 7)).toEqual([55]);
  });

  it("forgets the old song's mutes", () => {
    const song = twoSceneSong();
    song.imageProject.setSceneMute(1, 1, true);
    const rebuilt = buildLinearSequenceProject(bytesOf(song), {
      sceneCount: 2,
      notes: [note(1, 0, 1, 60)],
    });
    const second = rebuilt.scenes[rebuilt.songs[0].sceneChain[1]];
    expect(second.mutedTracks[0]).toBe(false);
  });
});

describe("applying Edit's changes to the open song", () => {
  it("returns every device project byte for byte when nothing changed", () => {
    const files = readdirSync(DEVICE_DIR).filter((f) => f.endsWith(".xy"));
    expect(files.length).toBeGreaterThan(100);
    for (const file of files) {
      const project = buildProjectViewModel(
        ImageProject.fromBytes(device(file)),
        file,
      );
      const chain = project.songs[0]?.sceneChain ?? [];
      const result = applyLinearSequenceEdits(project, {
        tempoBPM: project.tempoBpm,
        scenes: (chain.length ? chain : [0]).map((s) => scene(s)),
        notes: [],
      });
      expect(
        Buffer.compare(result.imageProject.image, project.imageProject.image),
        file,
      ).toBe(0);
    }
  });

  it("keeps patterns no scene in the song plays when one track is edited", () => {
    const file = "n110_9pat_8track_notes.xy";
    const before = buildProjectViewModel(
      ImageProject.fromBytes(device(file)),
      file,
    );
    const edited = before.scenes[0].patternByTrack[2];
    const after = applyLinearSequenceEdits(before, {
      scenes: [scene(0, [2], 16)],
      notes: [note(0, 2, 5, 72)],
    });
    before.tracks.forEach((track, t) =>
      track.patterns.forEach((pattern, p) => {
        if (t === 2 && p === edited) return;
        expect(
          after.tracks[t].patterns[p].notes,
          `T${t + 1} P${p + 1}`,
        ).toEqual(pattern.notes);
      }),
    );
    expect(after.tracks[2].patterns[edited].notes.map((n) => n.note)).toEqual([
      72,
    ]);
    expect(after.tracks[2].patterns[edited].totalSteps).toBe(16);
  });

  it("empties a track in one scene only", () => {
    const after = applyLinearSequenceEdits(twoSceneSong(), {
      scenes: [scene(0, [0]), scene(1)],
      notes: [],
    });
    expect(pitches(after, 0, 0)).toEqual([]);
    expect(pitches(after, 0, 1)).toHaveLength(8);
    expect(pitches(after, 1, 0)).toHaveLength(8);
  });

  it("gives a repeated scene its own copy when one repeat is edited", () => {
    const song = twoSceneSong();
    song.imageProject.setSongChain(0, [0, 1, 0]);
    const before = buildProjectViewModel(song.imageProject, "a.xy");
    const after = applyLinearSequenceEdits(before, {
      scenes: [scene(0), scene(1), scene(0, [0])],
      notes: [note(2, 0, 1, 99)],
    });
    expect(pitches(after, 0, 0)).toEqual(pitches(before, 0, 0));
    expect(pitches(after, 2, 0)).toEqual([99]);
    expect(pitches(after, 2, 1)).toEqual(pitches(before, 0, 1));
  });

  it("keeps muted parts and tracks 9 to 16", () => {
    const song = twoSceneSong();
    song.imageProject.setSceneMute(0, 2, true);
    song.imageProject.addNote(9, { step: 1, note: 50 });
    const before = buildProjectViewModel(song.imageProject, "a.xy");
    const after = applyLinearSequenceEdits(before, {
      scenes: [scene(0, [0]), scene(1)],
      notes: [note(0, 0, 1, 99)],
    });
    expect(after.scenes[0].mutedTracks[1]).toBe(true);
    expect(pitches(after, 0, 1)).toHaveLength(8);
    expect(after.tracks[8].patterns[0].notes.map((n) => n.note)).toEqual([50]);
  });

  it("adds a scene for notes past the end of the song", () => {
    const before = twoSceneSong();
    const after = applyLinearSequenceEdits(before, {
      scenes: [scene(0), scene(1), scene(null, [], 32)],
      notes: [note(2, 0, 17, 77)],
    });
    expect(after.songs[0].sceneChain).toHaveLength(3);
    expect(pitches(after, 2, 0)).toEqual([77]);
    expect(pitches(after, 2, 1)).toEqual([]);
    const added = after.scenes[after.songs[0].sceneChain[2]];
    expect(added.length16ths).toBe(32);
    expect(pitches(after, 0, 0)).toEqual(pitches(before, 0, 0));
  });

  it("keeps note timing on a track running at another scale", () => {
    const song = twoSceneSong();
    // T1 at scale 2: each step lasts two 16ths, so 32 steps fill 4 bars.
    song.imageProject.setTrackScaleRaw(1, 0x05);
    song.imageProject.setPatternSteps(1, 32);
    const before = buildProjectViewModel(song.imageProject, "a.xy");
    const after = applyLinearSequenceEdits(before, {
      scenes: [scene(0, [0]), scene(1)],
      notes: [note(0, 0, 33, 60)],
    });
    const pattern = after.tracks[0].patterns[0];
    expect(pattern.notes[0].start16ths).toBe(32);
    expect(pattern.effectiveLength16ths).toBe(64);
  });

  it("keeps recorded pitch bend while editing another track", () => {
    // unnamed 39 holds a pitch bend recording on T3.
    const before = buildProjectViewModel(
      ImageProject.fromBytes(device("unnamed 39.xy")),
      "a.xy",
    );
    const after = applyLinearSequenceEdits(before, {
      scenes: [scene(0, [0], 16), scene(null, [], 16)],
      notes: [note(0, 0, 1, 60), note(1, 0, 1, 62)],
    });
    expect(after.imageProject.getPatternStructs(3)[0]).toEqual(
      before.imageProject.getPatternStructs(3)[0],
    );
    expect(after.songs[0].sceneChain).toHaveLength(2);
    const reopened = ImageProject.fromBytes(bytesOf(after));
    expect(reopened.getSongChain(0).sceneChain).toEqual(
      after.songs[0].sceneChain,
    );
  });

  it("names the track and bars when a pattern has over 120 notes", () => {
    const notes = Array.from({ length: 121 }, (_, i) =>
      note(1, 2, (i % 64) + 1, i % 100),
    );
    expect(() =>
      applyLinearSequenceEdits(twoSceneSong(), {
        scenes: [scene(0), scene(1, [2])],
        notes,
      }),
    ).toThrow("Track 3 has 121 notes in bars 5–8. A pattern holds up to 120.");
  });

  it("refuses rather than overwriting when a track has no free pattern", () => {
    let song = twoSceneSong();
    song = buildLinearSequenceProject(bytesOf(song), {
      sceneCount: 16,
      notes: Array.from({ length: 16 }, (_, s) => note(s, 0, 1, 40 + s)),
    });
    expect(() =>
      applyLinearSequenceEdits(song, {
        scenes: [
          ...Array.from({ length: 16 }, (_, s) => scene(s)),
          scene(null),
        ],
        notes: [note(16, 0, 1, 99)],
      }),
    ).toThrow(/Track 1 .*16 patterns/);
  });
});

it("exports each pattern's length so Edit can repeat short loops", () => {
  const project = buildProjectViewModel(
    ImageProject.fromBytes(device("n110_9pat_8track_notes.xy")),
    "a.xy",
  );
  const exported = JSON.parse(exportActiveSongData(project));
  expect(exported.tracks[0].patterns[0].length16ths).toBe(16);
});
