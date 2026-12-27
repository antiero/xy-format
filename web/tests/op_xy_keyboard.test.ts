import { describe, expect, it } from "vitest";
import { OP_XY_KEYS } from "../src/lib/xy/opXyKeyboard";

describe("OP-XY keyboard guide", () => {
  it("covers the 24 keys from low F to high E", () => {
    expect(OP_XY_KEYS).toHaveLength(24);
    expect(OP_XY_KEYS[0]).toMatchObject({ midiNote: 53, noteName: "F" });
    expect(OP_XY_KEYS[23]).toMatchObject({ midiNote: 76, noteName: "E" });
    expect(OP_XY_KEYS.filter((key) => key.isBlack)).toHaveLength(10);
  });

  it("shows each common GM drum on the key it imports to", () => {
    const shown = OP_XY_KEYS.flatMap((key) =>
      key.gmNotes.map((note) => [note, key.noteName, key.drum]),
    );
    expect(shown).toEqual([
      [36, "F", "Kick"],
      [38, "G♯", "Snare 2"],
      [42, "C♯", "Closed hat"],
      [46, "D♯", "Open hat"],
      [45, "F", "Low tom"],
      [47, "G", "Mid tom"],
      [50, "A", "High tom"],
    ]);
  });
});
