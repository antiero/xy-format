import { readFileSync } from "fs";
import { writeMidi, type MidiData, type MidiEvent } from "midi-file";
import { describe, expect, it } from "vitest";
import {
  buildMidiProjectFromBytes,
  type MidiImportOptions,
} from "../src/lib/xy/midiImporter";
import { gmDrumNote } from "../src/lib/xy/drumMidi";
import { OP_XY_KEYS } from "../src/lib/xy/opXyKeyboard";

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

function channel10DrumMidi(notes: number[]): Uint8Array {
  const tpb = 480;
  const events: Array<{ tick: number; event: Omit<MidiEvent, "deltaTime"> }> =
    [];

  notes.forEach((noteNumber, index) => {
    const tick = index * 120;
    events.push(
      {
        tick,
        event: { type: "noteOn", channel: 9, noteNumber, velocity: 108 },
      },
      {
        tick: tick + 60,
        event: { type: "noteOff", channel: 9, noteNumber, velocity: 0 },
      },
    );
  });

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
        ...makeTrackFromAbsolute(events),
        { deltaTime: 0, type: "endOfTrack", meta: true },
      ],
    ],
  };
  return new Uint8Array(writeMidi(data));
}

function importedDrumNotes(
  gmNotes: number[],
  options: MidiImportOptions = {},
): number[] {
  const baseline = new Uint8Array(readFileSync(BASELINE));
  const result = buildMidiProjectFromBytes(
    channel10DrumMidi(gmNotes),
    "drums.mid",
    baseline,
    options,
  );
  return result.project.tracks[0].patterns[0].notes.map((note) => note.note);
}

describe("MIDI GM drum mapping", () => {
  // Checked by ear and by recording against OP-XY's Boop kit.
  it.each([
    ["Kick", [35, 36]],
    ["Snare", [38]],
    ["Snare 2", [40]],
    ["Rim", [37]],
    ["Clap", [39]],
    ["Tamb", [54]],
    ["Shaker", [69, 70, 82]],
    ["Closed hat", [42, 44]],
    ["Open hat", [46]],
    ["Clave", [75]],
    ["Low tom", [41, 43, 45]],
    ["Ride", [51, 53, 59]],
    ["Mid tom", [47, 66]],
    ["Crash", [49, 52, 55, 57]],
    ["High tom", [48, 50, 65]],
    ["Triangle", [80, 81]],
    ["Low conga", [61, 64]],
    ["High conga", [60, 62, 63]],
    ["Cowbell", [56]],
    ["Guiro", [73, 74]],
    ["Perc", [67, 68]],
    ["Perc 2", [76, 77]],
  ])("imports GM drums onto OP-XY's %s key", (drum, gmNotes) => {
    const key = OP_XY_KEYS.find((candidate) => candidate.drum === drum)!;
    expect(importedDrumNotes(gmNotes)).toEqual(gmNotes.map(() => key.midiNote));
  });

  it("brings exported drums back to the same key", () => {
    const keys = OP_XY_KEYS.map((key) => key.midiNote);
    const exported = keys.map(gmDrumNote);
    expect(new Set(exported).size).toBe(24);

    // GM has no second kick or closed hi-hat of its own to import separately.
    const merged: Record<number, number> = { 54: 53, 62: 61 };
    expect(importedDrumNotes(exported)).toEqual(
      keys.map((key) => merged[key] ?? key),
    );
  });

  it("can leave channel 10 drum note numbers unchanged", () => {
    const result = importedDrumNotes([36, 38, 42, 46, 70], {
      noteModes: { "0:9": "melody" },
    });

    expect(result).toEqual([36, 38, 42, 46, 70]);
  });

  it("reports each part's note mode, and previews the notes it writes", () => {
    const baseline = new Uint8Array(readFileSync(BASELINE));
    const result = buildMidiProjectFromBytes(
      channel10DrumMidi([36, 38, 42]),
      "drums.mid",
      baseline,
    );

    expect(result.summary.trackSelection?.tracks[0].noteMode).toBe("drums");
    expect(result.summary.trackSelection?.tracks[0].previewNotes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ note: 53 }),
        expect.objectContaining({ note: 55 }),
        expect.objectContaining({ note: 61 }),
      ]),
    );
  });
});

/** Parts of quarter notes on MIDI channels 1, 2, 3 and so on. */
function melodicMidi(parts: number[][]): Uint8Array {
  return new Uint8Array(
    writeMidi({
      header: { format: 1, numTracks: parts.length, ticksPerBeat: 480 },
      tracks: parts.map((pitches, channel) => [
        ...pitches.flatMap((noteNumber, index): MidiEvent[] => [
          {
            deltaTime: index === 0 ? 0 : 240,
            type: "noteOn",
            channel,
            noteNumber,
            velocity: 90,
          },
          {
            deltaTime: 240,
            type: "noteOff",
            channel,
            noteNumber,
            velocity: 0,
          },
        ]),
        { deltaTime: 0, type: "endOfTrack", meta: true },
      ]),
    }),
  );
}

describe("note mode of each MIDI part", () => {
  // Every pitch here is one the GM drum map would change.
  const LOW = [36, 38, 42, 45, 47, 50, 46, 44];
  const importMidi = (midi: Uint8Array, options: MidiImportOptions = {}) =>
    buildMidiProjectFromBytes(
      midi,
      "parts.mid",
      new Uint8Array(readFileSync(BASELINE)),
      options,
    );
  const imported = (result: ReturnType<typeof importMidi>) =>
    result.summary.trackSelection!.tracks.map((track) => ({
      opXyTrack: track.assignedOpXyTracks[0] + 1,
      notes: result.project.tracks[
        track.assignedOpXyTracks[0]
      ].patterns[0].notes.map((note) => note.note),
      preview: track.previewNotes.map((note) => note.note),
    }));

  it.each([2, 8])(
    "keeps the notes of %i chosen melodic parts on any OP-XY track",
    (count) => {
      const parts = Array.from({ length: count }, (_, i) =>
        LOW.map((_, n) => LOW[(n + i) % LOW.length]),
      );
      const midi = melodicMidi(parts);
      const ids = importMidi(midi).summary.trackSelection!.tracks.map(
        (track) => track.id,
      );
      const result = imported(importMidi(midi, { selectedTrackIds: ids }));

      expect(result.map((part) => part.notes)).toEqual(parts);
      expect(result.map((part) => part.preview)).toEqual(parts);
      if (count <= 6) {
        result.forEach((part) => expect(part.opXyTrack).toBeGreaterThan(2));
      }
    },
  );

  it("converts and places a part as drums when asked, on any channel", () => {
    const midi = melodicMidi([
      [60, 62, 64, 65],
      [36, 42, 38, 42],
    ]);
    const { tracks } = importMidi(midi).summary.trackSelection!;
    expect(tracks.map((track) => track.noteMode)).toEqual(["melody", "melody"]);

    const result = importMidi(midi, {
      selectedTrackIds: tracks.map((track) => track.id),
      noteModes: { [tracks[1].id]: "drums" },
    });
    const [melody, drums] = imported(result);
    expect(melody.notes).toEqual([60, 62, 64, 65]);
    expect(drums).toEqual({
      opXyTrack: 1,
      notes: [53, 61, 55, 61],
      preview: [53, 61, 55, 61],
    });
    expect(result.summary.trackSelection!.tracks[1].presetId).toBe("drum-boop");
  });
});
