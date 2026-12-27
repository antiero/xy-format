import { describe, expect, it } from "vitest";
import { OP_XY_KEYS } from "../src/lib/xy/opXyKeyboard";

describe("OP-XY keyboard guide", () => {
  it("covers the 24 keys from low F to high E", () => {
    expect(OP_XY_KEYS).toHaveLength(24);
    expect(OP_XY_KEYS[0]).toMatchObject({ midiNote: 53, noteName: "F" });
    expect(OP_XY_KEYS[23]).toMatchObject({ midiNote: 76, noteName: "E" });
    expect(OP_XY_KEYS.filter((key) => key.isBlack)).toHaveLength(10);
  });

  it("shows a GM drum note on every key that one imports to", () => {
    expect(OP_XY_KEYS.map((key) => [key.drum, key.gmNote])).toEqual([
      ["Kick", 36],
      ["Kick 2", undefined],
      ["Snare", 38],
      ["Snare 2", 40],
      ["Rim", 37],
      ["Clap", 39],
      ["Tamb", 54],
      ["Shaker", 70],
      ["Closed hat", 42],
      ["Closed hat 2", undefined],
      ["Open hat", 46],
      ["Clave", 75],
      ["Low tom", 45],
      ["Ride", 51],
      ["Mid tom", 47],
      ["Crash", 49],
      ["High tom", 50],
      ["Triangle", 81],
      ["Low conga", 64],
      ["High conga", 63],
      ["Cowbell", 56],
      ["Guiro", 73],
      ["Perc", 67],
      ["Perc 2", 76],
    ]);
  });
});
