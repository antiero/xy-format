import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { writeMidi, type MidiData, type MidiEvent } from "midi-file";
import { buildMidiProjectFromBytes } from "../src/lib/xy/midiImporter";
import { midiImportNeedsEditor } from "../src/lib/xy/midiImportWorkflow";
import { resolvePatternPresetId } from "../src/lib/xy/opXyPresets";

const BASELINE = "../src/one-off-changes-from-default/unnamed 1.xy";

function makeTrackFromAbsolute(
  events: Array<{ tick: number; event: Omit<MidiEvent, "deltaTime"> }>,
): MidiEvent[] {
  const sorted = [...events].sort(
    (a, b) => a.tick - b.tick || (a.event.type === "noteOff" ? -1 : 1),
  );
  let lastTick = 0;
  return sorted.map(({ tick, event }) => {
    const deltaTime = tick - lastTick;
    lastTick = tick;
    return { ...event, deltaTime } as MidiEvent;
  });
}

function singlePolyphonicLaneMidi(): Uint8Array {
  const tpb = 480;
  const bar = tpb * 4;
  const noteEvents: Array<{
    tick: number;
    event: Omit<MidiEvent, "deltaTime">;
  }> = [];
  const voicings = [
    [60, 64, 67],
    [57, 60, 64],
    [62, 65, 69],
    [55, 59, 62],
  ];

  for (let b = 0; b < 8; b++) {
    for (const beat of [0, 2]) {
      const onset = b * bar + beat * tpb;
      for (const pitch of voicings[b % voicings.length]) {
        noteEvents.push({
          tick: onset,
          event: {
            type: "noteOn",
            channel: 7,
            noteNumber: pitch,
            velocity: 86,
          },
        });
        noteEvents.push({
          tick: onset + tpb * 2,
          event: {
            type: "noteOff",
            channel: 7,
            noteNumber: pitch,
            velocity: 0,
          },
        });
      }
    }
  }

  const data: MidiData = {
    header: { format: 1, numTracks: 2, ticksPerBeat: tpb },
    tracks: [
      [
        {
          deltaTime: 0,
          type: "setTempo",
          meta: true,
          microsecondsPerBeat: Math.round(60_000_000 / 98),
        },
        { deltaTime: 0, type: "endOfTrack", meta: true },
      ],
      [
        ...makeTrackFromAbsolute(noteEvents),
        { deltaTime: 0, type: "endOfTrack", meta: true },
      ],
    ],
  };
  return new Uint8Array(writeMidi(data));
}

function oneBarDrumMidi(): Uint8Array {
  const tpb = 480;
  const noteEvents: Array<{
    tick: number;
    event: Omit<MidiEvent, "deltaTime">;
  }> = [];

  for (const tick of [0, 480, 960, 1440, 1800]) {
    const noteNumber = tick % 960 === 0 ? 36 : 42;
    noteEvents.push(
      {
        tick,
        event: {
          type: "noteOn",
          channel: 9,
          noteNumber,
          velocity: 114,
        },
      },
      {
        tick: tick + 90,
        event: {
          type: "noteOff",
          channel: 9,
          noteNumber,
          velocity: 0,
        },
      },
    );
  }

  const data: MidiData = {
    header: { format: 0, numTracks: 1, ticksPerBeat: tpb },
    tracks: [
      [
        {
          deltaTime: 0,
          type: "setTempo",
          meta: true,
          microsecondsPerBeat: 500_000,
        },
        ...makeTrackFromAbsolute(noteEvents),
        { deltaTime: 30, type: "endOfTrack", meta: true },
      ],
    ],
  };
  return new Uint8Array(writeMidi(data));
}

function programmedHarpsichordMidi(): Uint8Array {
  const tpb = 480;
  const events: Array<{
    tick: number;
    event: Omit<MidiEvent, "deltaTime">;
  }> = [
    { tick: 0, event: { type: "trackName", meta: true, text: "Harpsi" } },
    {
      tick: 0,
      event: { type: "controller", channel: 2, controllerType: 0, value: 3 },
    },
    {
      tick: 0,
      event: { type: "controller", channel: 2, controllerType: 32, value: 5 },
    },
    {
      tick: 0,
      event: { type: "programChange", channel: 2, programNumber: 6 },
    },
  ];
  for (let beat = 0; beat < 16; beat++) {
    const tick = beat * tpb;
    events.push(
      {
        tick,
        event: {
          type: "noteOn",
          channel: 2,
          noteNumber: 60 + (beat % 4),
          velocity: 90,
        },
      },
      {
        tick: tick + tpb / 2,
        event: {
          type: "noteOff",
          channel: 2,
          noteNumber: 60 + (beat % 4),
          velocity: 0,
        },
      },
    );
  }
  const data: MidiData = {
    header: { format: 0, numTracks: 1, ticksPerBeat: tpb },
    tracks: [
      [
        ...makeTrackFromAbsolute(events),
        { deltaTime: 0, type: "endOfTrack", meta: true },
      ],
    ],
  };
  return new Uint8Array(writeMidi(data));
}

function trackString(
  result: ReturnType<typeof buildMidiProjectFromBytes>,
  track: number,
  relativeOffset: number,
  capacity: number,
): string {
  const project = result.project.imageProject;
  const start = project.trackStart(track) + relativeOffset;
  const bytes = project.image.subarray(start, start + capacity);
  const end = bytes.indexOf(0);
  return new TextDecoder().decode(end >= 0 ? bytes.subarray(0, end) : bytes);
}

function longDistinctDrumMidi(patternCount = 17): Uint8Array {
  const tpb = 480;
  const bar = tpb * 4;
  const noteEvents: Array<{
    tick: number;
    event: Omit<MidiEvent, "deltaTime">;
  }> = [];
  const accentNotes = [
    36, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53,
  ];

  // Distinct 4-bar windows. Seventeen exceeds one track's 16-pattern limit,
  // so the importer must place the final window in a muted bank on a spare
  // instrument track while retaining every Song scene.
  for (let pattern = 0; pattern < patternCount; pattern++) {
    const base = pattern * 4 * bar;
    const accentOffset = tpb;
    const accentNote = accentNotes[pattern % accentNotes.length];
    const accentVelocity = 96 - pattern;
    for (let barIndex = 0; barIndex < 4; barIndex++) {
      const onset = base + barIndex * bar;
      noteEvents.push(
        {
          tick: onset,
          event: {
            type: "noteOn",
            channel: 9,
            noteNumber: 36,
            velocity: 100,
          },
        },
        {
          tick: onset + 120,
          event: {
            type: "noteOff",
            channel: 9,
            noteNumber: 36,
            velocity: 0,
          },
        },
        {
          tick: onset + accentOffset,
          event: {
            type: "noteOn",
            channel: 9,
            noteNumber: accentNote,
            velocity: accentVelocity,
          },
        },
        {
          tick: onset + accentOffset + 120,
          event: {
            type: "noteOff",
            channel: 9,
            noteNumber: accentNote,
            velocity: 0,
          },
        },
      );
    }
  }

  const data: MidiData = {
    header: { format: 1, numTracks: 2, ticksPerBeat: tpb },
    tracks: [
      [
        {
          deltaTime: 0,
          type: "setTempo",
          meta: true,
          microsecondsPerBeat: Math.round(60_000_000 / 120),
        },
        { deltaTime: 0, type: "endOfTrack", meta: true },
      ],
      [
        ...makeTrackFromAbsolute(noteEvents),
        { deltaTime: 0, type: "endOfTrack", meta: true },
      ],
    ],
  };
  return new Uint8Array(writeMidi(data));
}

function manyMelodicTracksMidi(trackCount: number): Uint8Array {
  const tpb = 480;
  const bar = tpb * 4;
  const tracks: MidiEvent[][] = [
    [
      {
        deltaTime: 0,
        type: "setTempo",
        meta: true,
        microsecondsPerBeat: Math.round(60_000_000 / 112),
      },
      { deltaTime: 0, type: "endOfTrack", meta: true },
    ],
  ];

  for (let trackIndex = 0; trackIndex < trackCount; trackIndex++) {
    const pitch = 48 + trackIndex;
    const noteEvents: Array<{
      tick: number;
      event: Omit<MidiEvent, "deltaTime">;
    }> = [
      {
        tick: 0,
        event: {
          type: "trackName",
          meta: true,
          text: `Source ${trackIndex + 1}`,
        },
      },
    ];

    for (let barIndex = 0; barIndex < 8; barIndex++) {
      const onset = barIndex * bar;
      noteEvents.push(
        {
          tick: onset,
          event: {
            type: "noteOn",
            channel: trackIndex % 8,
            noteNumber: pitch,
            velocity: 82,
          },
        },
        {
          tick: onset + tpb,
          event: {
            type: "noteOff",
            channel: trackIndex % 8,
            noteNumber: pitch,
            velocity: 0,
          },
        },
      );
    }

    tracks.push([
      ...makeTrackFromAbsolute(noteEvents),
      { deltaTime: 0, type: "endOfTrack", meta: true },
    ]);
  }

  const data: MidiData = {
    header: { format: 1, numTracks: tracks.length, ticksPerBeat: tpb },
    tracks,
  };
  return new Uint8Array(writeMidi(data));
}

function manyLongDistinctTracksMidi(
  trackCount: number,
  patternCount = 10,
): Uint8Array {
  const tpb = 480;
  const bar = tpb * 4;
  const tracks: MidiEvent[][] = [
    [
      {
        deltaTime: 0,
        type: "setTempo",
        meta: true,
        microsecondsPerBeat: Math.round(60_000_000 / 120),
      },
      { deltaTime: 0, type: "endOfTrack", meta: true },
    ],
  ];

  for (let trackIndex = 0; trackIndex < trackCount; trackIndex++) {
    const noteEvents: Array<{
      tick: number;
      event: Omit<MidiEvent, "deltaTime">;
    }> = [
      {
        tick: 0,
        event: {
          type: "trackName",
          meta: true,
          text: `Long ${trackIndex + 1}`,
        },
      },
    ];

    for (let pattern = 0; pattern < patternCount; pattern++) {
      const pitch = 48 + trackIndex * 5 + pattern;
      for (let barIndex = 0; barIndex < 4; barIndex++) {
        const onset = (pattern * 4 + barIndex) * bar;
        noteEvents.push(
          {
            tick: onset,
            event: {
              type: "noteOn",
              channel: trackIndex,
              noteNumber: pitch,
              velocity: 88,
            },
          },
          {
            tick: onset + tpb,
            event: {
              type: "noteOff",
              channel: trackIndex,
              noteNumber: pitch,
              velocity: 0,
            },
          },
        );
      }
    }

    tracks.push([
      ...makeTrackFromAbsolute(noteEvents),
      { deltaTime: 0, type: "endOfTrack", meta: true },
    ]);
  }

  const data: MidiData = {
    header: { format: 1, numTracks: tracks.length, ticksPerBeat: tpb },
    tracks,
  };
  return new Uint8Array(writeMidi(data));
}

describe("MIDI new-project importer", () => {
  it("uses Bank Select and Program Change to recommend and author a factory pluck", () => {
    const baseline = new Uint8Array(readFileSync(BASELINE));
    const result = buildMidiProjectFromBytes(
      programmedHarpsichordMidi(),
      "golden-brown.mid",
      baseline,
    );
    const track = result.summary.trackSelection?.tracks[0];

    expect(track).toMatchObject({
      programNumber: 6,
      programName: "Harpsichord",
      bankMSB: 3,
      bankLSB: 5,
      presetId: "pluck-dielectric",
    });
    expect(track?.assignedOpXyTracks).toHaveLength(1);
    const opXyTrack = (track?.assignedOpXyTracks[0] ?? 0) + 1;
    expect(trackString(result, opXyTrack, 0x453f, 48)).toBe("pluck/dielectric");
  });

  it("authors a selected factory Strings sound from its Track 8 donor", () => {
    const baseline = new Uint8Array(readFileSync(BASELINE));
    const donor = new Uint8Array(
      readFileSync(
        "../src/factory-preset-captures/firmware-1.1.21/strings/ensemble.xy",
      ),
    );
    const initial = buildMidiProjectFromBytes(
      programmedHarpsichordMidi(),
      "strings.mid",
      baseline,
    );
    const trackId = initial.summary.trackSelection?.tracks[0]?.id;
    expect(trackId).toBeDefined();
    const result = buildMidiProjectFromBytes(
      programmedHarpsichordMidi(),
      "strings.mid",
      baseline,
      { presetIdsByTrack: { [trackId!]: "strings-ensemble" } },
      { "strings-ensemble": donor },
    );
    const track = result.summary.trackSelection?.tracks[0];

    expect(track?.presetId).toBe("strings-ensemble");
    expect(
      trackString(result, (track?.assignedOpXyTracks[0] ?? 0) + 1, 0x453f, 48),
    ).toBe("strings/ensemble");
  });

  it("keeps OS 1.2.0 Drumline donors off older-firmware baselines", () => {
    const drumline = new Uint8Array(
      readFileSync(
        "../src/factory-preset-captures/firmware-1.2.0/batches/drumline01.xy",
      ),
    );
    const author = (baseline: Uint8Array) => {
      const initial = buildMidiProjectFromBytes(
        programmedHarpsichordMidi(),
        "drumline.mid",
        baseline,
      );
      const trackId = initial.summary.trackSelection?.tracks[0]?.id;
      expect(trackId).toBeDefined();
      const result = buildMidiProjectFromBytes(
        programmedHarpsichordMidi(),
        "drumline.mid",
        baseline,
        { presetIdsByTrack: { [trackId!]: "drumline-atom" } },
        { "drumline-atom": drumline },
      );
      const track = result.summary.trackSelection?.tracks[0];
      const path = trackString(
        result,
        (track?.assignedOpXyTracks[0] ?? 0) + 1,
        0x453f,
        48,
      );
      // The summary must name the sound that was actually written.
      expect(track?.presetId).toBe(resolvePatternPresetId(path, 0));
      return path;
    };

    // Old header (09130386): untested on hardware, so the donor is withheld.
    expect(author(new Uint8Array(readFileSync(BASELINE)))).not.toBe(
      "drumline/atom",
    );
    // Same firmware family (09140786): the donor is used.
    expect(
      author(
        new Uint8Array(
          readFileSync(
            "../src/factory-preset-captures/firmware-1.2.0/batches/drumline02.xy",
          ),
        ),
      ),
    ).toBe("drumline/atom");
  });

  it("authors a one-bar MIDI as a 16-step pattern without trailing silence", () => {
    const baseline = new Uint8Array(readFileSync(BASELINE));
    const result = buildMidiProjectFromBytes(
      oneBarDrumMidi(),
      "amen-break.mid",
      baseline,
    );

    expect(result.summary).toMatchObject({
      patterns: 1,
      scenes: 1,
      totalBars: 1,
      sourceTotalBars: 1,
      sourceTotal16ths: 16,
      rangeStart16ths: 0,
      rangeEnd16ths: 16,
    });
    expect(result.summary.trackSelection?.total16ths).toBe(16);
    expect(result.project.tracks[0].patterns[0].totalSteps).toBe(16);
    expect(result.project.scenes[0].length16ths).toBe(16);
    expect(result.project.songs[0].sceneChain).toEqual([0]);
  });

  it("reuses a repeated chord pattern across Song scenes without duplicating a second chord slot", () => {
    const baseline = new Uint8Array(readFileSync(BASELINE));
    const result = buildMidiProjectFromBytes(
      singlePolyphonicLaneMidi(),
      "single-chord.mid",
      baseline,
      {
        bpmOverride: 101.5,
      },
    );

    expect(result.summary).toMatchObject({
      bpm: expect.closeTo(101.5, 0.01),
      patterns: 2,
      totalBars: 8,
      activeTracks: [7],
    });
    expect(result.summary.notesPerPatternByTrack[7]).toEqual([24, 24]);
    expect(result.summary.notesPerPatternByTrack[8]).toBeUndefined();
    expect(result.project.fileName).toBe("singlechord.xy");
    expect(result.project.modified).toBe(true);
    expect(result.project.tempoBpm).toBeCloseTo(101.5, 1);
    expect(result.project.tracks[6].patterns).toHaveLength(1);
    expect(result.project.tracks[6].patterns[0].notes).toHaveLength(24);
    expect(result.project.songs[0].sceneChain).toEqual([0, 1]);
  });

  it("keeps all long-MIDI scenes by banking a seventeenth unique pattern on a spare track", () => {
    const baseline = new Uint8Array(readFileSync(BASELINE));
    const result = buildMidiProjectFromBytes(
      longDistinctDrumMidi(),
      "long-drums.mid",
      baseline,
    );

    expect(result.summary).toMatchObject({
      patterns: 17,
      totalBars: 68,
      importedNotes: 136,
      activeTracks: [1, 2],
    });
    expect(result.summary.notesPerPatternByTrack[1]).toHaveLength(17);
    expect(result.project.tracks[0].patterns).toHaveLength(16);
    expect(result.project.tracks[1].patterns).toHaveLength(1);
    expect(result.project.songs[0].sceneChain).toEqual(
      Array.from({ length: 17 }, (_, index) => index),
    );

    for (let sceneIndex = 0; sceneIndex < 16; sceneIndex++) {
      const scene = result.project.scenes[sceneIndex];
      expect(scene.present).toBe(true);
      expect(scene.patternByTrack.slice(0, 2)).toEqual([sceneIndex, 0]);
      expect(scene.mutedTracks.slice(0, 2)).toEqual([false, true]);
    }
    expect(result.project.scenes[16].present).toBe(true);
    expect(result.project.scenes[16].patternByTrack.slice(0, 2)).toEqual([
      0, 0,
    ]);
    expect(result.project.scenes[16].mutedTracks.slice(0, 2)).toEqual([
      true,
      false,
    ]);
  });

  it("constrains over-capacity MIDI files with selectable source lanes", () => {
    const baseline = new Uint8Array(readFileSync(BASELINE));
    const midi = manyMelodicTracksMidi(10);
    const result = buildMidiProjectFromBytes(midi, "many.mid", baseline);

    expect(result.summary.trackSelection).toMatchObject({
      isSelectionRecommended: true,
      requiredBankCount: 10,
      selectedBankCount: 8,
      totalBars: 8,
      total16ths: 128,
    });
    expect(result.summary.trackSelection?.tracks).toHaveLength(10);
    expect(result.summary.trackSelection?.tracks[0]).toMatchObject({
      name: "Source 1",
      noteCount: 8,
      bankCount: 1,
    });
    expect(result.summary.trackSelection?.selectedTrackIds).toHaveLength(8);
    expect(result.summary.activeTracks).toHaveLength(8);
  });

  it("uses explicit selected MIDI source lanes for project generation", () => {
    const baseline = new Uint8Array(readFileSync(BASELINE));
    const midi = manyMelodicTracksMidi(10);
    const result = buildMidiProjectFromBytes(midi, "many.mid", baseline, {
      selectedTrackIds: ["2:1", "4:3"],
    });

    expect(result.summary.trackSelection?.selectedTrackIds).toEqual([
      "2:1",
      "4:3",
    ]);
    expect(result.summary.trackSelection?.selectedBankCount).toBe(2);
    expect(result.summary.activeTracks).toHaveLength(2);
    expect(result.summary.importedNotes).toBe(16);
  });

  it("can fit an over-bank selection by shortening the MIDI range", () => {
    const baseline = new Uint8Array(readFileSync(BASELINE));
    const midi = manyLongDistinctTracksMidi(5, 17);
    const result = buildMidiProjectFromBytes(midi, "long-many.mid", baseline, {
      selectedTrackIds: ["1:0", "2:1", "3:2", "4:3", "5:4"],
      fitToCapacity: true,
    });

    expect(result.summary.rangeWasAutoFit).toBe(true);
    expect(result.summary.totalBars).toBe(64);
    expect(result.summary.sourceTotalBars).toBe(68);
    expect(result.summary.trackSelection?.selectedBankCount).toBe(5);
    expect(result.summary.activeTracks).toHaveLength(5);
  });

  it("shortens MIDI-derived project filenames for OP-XY projects", () => {
    const baseline = new Uint8Array(readFileSync(BASELINE));
    const midi = singlePolyphonicLaneMidi();

    expect(
      buildMidiProjectFromBytes(
        midi,
        "Deep Purple - Child In Time (Gennaro Marchese).mid",
        baseline,
      ).project.fileName,
    ).toBe("childintime.xy");
    expect(
      buildMidiProjectFromBytes(
        midi,
        "Phil Collins - In The Air Tonight (Music Sales Ltd.).mid",
        baseline,
      ).project.fileName,
    ).toBe("intheairtonight.xy");
    expect(
      buildMidiProjectFromBytes(
        midi,
        "01 - Artist - A Very Long Song Title.mid",
        baseline,
      ).project.fileName,
    ).toBe("averylongsongtit.xy");
  });
});

function denseChordMidi(bars: number, hitsPerBar: number): Uint8Array {
  const tpb = 480;
  const sixteenth = tpb / 4;
  const voicings = [
    [57, 61, 66],
    [57, 62, 66],
    [56, 59, 64],
    [56, 61, 65],
  ];
  const noteEvents: Array<{
    tick: number;
    event: Omit<MidiEvent, "deltaTime">;
  }> = [];
  for (let b = 0; b < bars; b++) {
    for (let hit = 0; hit < hitsPerBar; hit++) {
      const onset = (b * 16 + hit) * sixteenth;
      for (const pitch of voicings[b % voicings.length]) {
        noteEvents.push({
          tick: onset,
          event: {
            type: "noteOn",
            channel: 0,
            noteNumber: pitch,
            velocity: 100,
          },
        });
        noteEvents.push({
          tick: onset + sixteenth / 2,
          event: {
            type: "noteOff",
            channel: 0,
            noteNumber: pitch,
            velocity: 0,
          },
        });
      }
    }
  }
  const data: MidiData = {
    header: { format: 1, numTracks: 2, ticksPerBeat: tpb },
    tracks: [
      [
        {
          deltaTime: 0,
          type: "setTempo",
          meta: true,
          microsecondsPerBeat: 500_000,
        },
        { deltaTime: 0, type: "endOfTrack", meta: true },
      ],
      [
        ...makeTrackFromAbsolute(noteEvents),
        { deltaTime: 0, type: "endOfTrack", meta: true },
      ],
    ],
  };
  return new Uint8Array(writeMidi(data));
}

function sceneAudibleNotes(
  result: ReturnType<typeof buildMidiProjectFromBytes>,
  sceneIndex: number,
): { notes: string[]; tracks: number[] } {
  const project = result.project.imageProject;
  const notes: string[] = [];
  const tracks: number[] = [];
  for (let track = 1; track <= 8; track++) {
    if (project.getSceneMute(sceneIndex, track)) continue;
    const pattern = project.getScenePattern(sceneIndex, track);
    const trackNotes = project.getNotes(track, pattern);
    if (trackNotes.length === 0) continue;
    tracks.push(track);
    notes.push(...trackNotes.map((note) => `${note.tick}:${note.note}`));
  }
  return { notes: notes.sort(), tracks };
}

describe("MIDI import past the 120-note pattern limit", () => {
  it("spills extra notes onto a spare track with the same sound", () => {
    const baseline = new Uint8Array(readFileSync(BASELINE));
    // 16 triads per bar = 192 notes per 4-bar pattern.
    const result = buildMidiProjectFromBytes(
      denseChordMidi(8, 16),
      "dense.mid",
      baseline,
    );
    const project = result.project.imageProject;

    for (const sceneIndex of [0, 1]) {
      const { notes, tracks } = sceneAudibleNotes(result, sceneIndex);
      expect(notes).toHaveLength(192);
      expect(new Set(notes).size).toBe(192);
      expect(tracks.length).toBeGreaterThanOrEqual(2);
      for (const track of tracks) {
        const pattern = project.getScenePattern(sceneIndex, track);
        expect(project.noteCount(track, pattern)).toBeLessThanOrEqual(120);
        expect(project.getPresetPath(track, pattern)).toBe(
          project.getPresetPath(
            tracks[0],
            project.getScenePattern(sceneIndex, tracks[0]),
          ),
        );
      }
    }
    expect(result.summary.importedNotes).toBe(384);
  });

  it("keeps overflow silent in a shorter final section", () => {
    const baseline = new Uint8Array(readFileSync(BASELINE));
    // 6 bars: a dense 4-bar scene, then a 2-bar scene with 96 notes.
    const result = buildMidiProjectFromBytes(
      denseChordMidi(6, 16),
      "dense-short-end.mid",
      baseline,
    );
    const project = result.project.imageProject;
    expect(sceneAudibleNotes(result, 0).notes).toHaveLength(192);
    const last = sceneAudibleNotes(result, 1);
    expect(last.notes).toHaveLength(96);
    expect(last.tracks).toHaveLength(1);
    expect(result.project.scenes[1].length16ths).toBe(32);
    for (let track = 1; track <= 8; track++) {
      const pattern = project.getScenePattern(1, track);
      expect(project.getPatternSteps(track, pattern)).toBeLessThanOrEqual(32);
    }
  });

  it("keeps patterns under the limit on a single track", () => {
    const baseline = new Uint8Array(readFileSync(BASELINE));
    // 10 triads per bar = 120 notes: exactly at the limit.
    const result = buildMidiProjectFromBytes(
      denseChordMidi(4, 10),
      "full.mid",
      baseline,
    );
    const { notes, tracks } = sceneAudibleNotes(result, 0);
    expect(notes).toHaveLength(120);
    expect(tracks).toHaveLength(1);
  });
});

type Part = { channel: number; notes: Array<[tick: number, pitch: number]> };

/** Each part on its own MIDI track, every note an eighth long. */
function partsMidi(parts: Part[]): Uint8Array {
  return new Uint8Array(
    writeMidi({
      header: { format: 1, numTracks: parts.length, ticksPerBeat: 480 },
      tracks: parts.map(({ channel, notes }) => [
        ...makeTrackFromAbsolute(
          notes.flatMap(([tick, noteNumber]) => [
            {
              tick,
              event: { type: "noteOn", channel, noteNumber, velocity: 90 },
            },
            {
              tick: tick + 240,
              event: { type: "noteOff", channel, noteNumber, velocity: 0 },
            },
          ]),
        ),
        { deltaTime: 0, type: "endOfTrack", meta: true },
      ]),
    }),
  );
}

describe("MIDI tracks with only one or two notes", () => {
  const BAR = 1920;
  const importParts = (parts: Part[]) =>
    buildMidiProjectFromBytes(
      partsMidi(parts),
      "sparse.mid",
      new Uint8Array(readFileSync(BASELINE)),
    );
  /** Notes per pattern on every instrument track, as pitch@tick. */
  const notesOn = ({ project }: ReturnType<typeof importParts>) =>
    Array.from({ length: 8 }, (_, t) =>
      Array.from(
        { length: project.imageProject.getPatternCount(t + 1) },
        (_, p) =>
          project.imageProject
            .getNotes(t + 1, p)
            .map((note) => `${note.note}@${note.tick}`),
      ),
    );
  const melody = (channel: number, base: number, count = 32): Part => ({
    channel,
    notes: Array.from({ length: count }, (_, i) => [
      Math.floor((i * 8 * BAR) / count),
      base + ((i * (channel + 1)) % 5),
    ]),
  });

  it.each([1, 2])("imports a %i-note track beside a busy one", (count) => {
    const lead = melody(0, 60);
    const drone: Part = {
      channel: 1,
      notes: [
        [0, 45] as [number, number],
        [4 * BAR, 47] as [number, number],
      ].slice(0, count),
    };
    const result = importParts([lead, drone]);

    expect(result.summary.importedNotes).toBe(32 + count);
    expect(result.summary.trackSelection?.selectedTrackIds).toHaveLength(2);
    const added = result.summary.trackSelection!.tracks.find(
      (track) => track.noteCount === count,
    )!.assignedOpXyTracks[0];
    const before = notesOn(importParts([lead]));
    const after = notesOn(result);
    expect(after[added].flat()).toEqual(["45@0", "47@0"].slice(0, count));
    // Everything the busy track wrote stays where it was.
    before.forEach((patterns, track) => {
      if (track !== added) expect(after[track]).toEqual(patterns);
    });
  });

  it("imports a file where every track is that short", () => {
    const result = importParts([
      { channel: 0, notes: [[0, 60]] },
      {
        channel: 1,
        notes: [
          [0, 48],
          [BAR, 50],
        ],
      },
    ]);
    expect(result.summary.importedNotes).toBe(3);
  });

  it("keeps a lone crash on a drum track", () => {
    const result = importParts([
      melody(0, 60),
      { channel: 9, notes: [[0, 49]] },
    ]);
    expect(notesOn(result)[0].flat()).toEqual(["68@0"]);
  });

  it("never takes a track that busier parts need", () => {
    // 4 parts of 300 notes per pattern: three 120-note layers each.
    const busy = [0, 1, 2, 3].map((channel) =>
      melody(channel, 50 + channel * 6, 600),
    );
    const alone = importParts(busy);
    const result = importParts([...busy, { channel: 5, notes: [[0, 45]] }]);

    expect(notesOn(result)).toEqual(notesOn(alone));
    const stray = result.summary.trackSelection!.tracks.find(
      (track) => track.noteCount === 1,
    )!;
    expect(stray.assignedOpXyTracks).toEqual([]);
    expect(result.summary.trackSelection!.selectedTrackIds).not.toContain(
      stray.id,
    );
  });
});

describe("MIDI parts that suit no OP-XY track's usual role", () => {
  const BAR = 1920;
  const importParts = (parts: Part[]) =>
    buildMidiProjectFromBytes(
      partsMidi(parts),
      "parts.mid",
      new Uint8Array(readFileSync(BASELINE)),
    );
  /** A single-note line, too high for a bass and with no chords. */
  const line = (channel: number, count = 32): Part => ({
    channel,
    notes: Array.from({ length: count }, (_, i) => [
      Math.floor((i * 8 * BAR) / count),
      64 + channel + (i % 11),
    ]),
  });
  /** Sounding pitches of each part, from the tracks it was placed on. */
  const placed = (result: ReturnType<typeof importParts>) =>
    result.summary.trackSelection!.tracks.map((track) =>
      track.assignedOpXyTracks.flatMap((host) =>
        result.project.tracks[host].patterns.flatMap((pattern) =>
          pattern.notes.map((note) => note.note),
        ),
      ),
    );
  const pitches = (parts: Part[]) =>
    parts.map((part) => part.notes.map(([, note]) => note));

  it.each([4, 5, 6, 7, 8])("imports all %i melodic lines", (count) => {
    const parts = Array.from({ length: count }, (_, i) => line(i));
    const result = importParts(parts);

    expect(placed(result)).toEqual(pitches(parts));
    const used = result.summary.trackSelection!.tracks.flatMap(
      (track) => track.assignedOpXyTracks,
    );
    expect(new Set(used).size).toBe(count);
    // The drum tracks are a last resort.
    expect(used.some((track) => track < 2)).toBe(count > 6);
  });

  it("imports a part too short to have a role", () => {
    const parts = [line(0), line(1), line(2), line(3, 3)];
    expect(placed(importParts(parts))).toEqual(pitches(parts));
  });

  it("puts a short drum part on a drum track", () => {
    const result = importParts([
      line(0),
      {
        channel: 9,
        notes: [
          [0, 36],
          [480, 38],
          [960, 36],
          [1440, 38],
        ],
      },
    ]);
    const drums = result.summary.trackSelection!.tracks[1];
    expect(drums.assignedOpXyTracks).toEqual([0]);
  });

  it("leaves a part out, for the editor, before losing a busier part's notes", () => {
    // 3 parts of 300 notes per pattern: three 120-note layers each.
    const busy = [line(0, 600), line(1, 600), line(2, 600)];
    const alone = importParts(busy);
    const result = importParts([...busy, line(3)]);

    expect(result.summary.importedNotes).toBe(alone.summary.importedNotes);
    expect(result.summary.trackSelection!.tracks[3].assignedOpXyTracks).toEqual(
      [],
    );
    expect(midiImportNeedsEditor(result.summary)).toBe(true);
  });
});
