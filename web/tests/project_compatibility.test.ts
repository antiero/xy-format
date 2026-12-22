import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  loadXYFile,
  openUnverifiedForEditing,
} from "../src/lib/xy/projectLoader";
import { statusAfterLinearImport } from "../src/lib/xy/projectCompatibility";

const baseline = new Uint8Array(
  readFileSync(new URL("../public/baselines/blank.xy", import.meta.url)),
);

const drumline01 = new Uint8Array(
  readFileSync(
    new URL(
      "../../src/factory-preset-captures/firmware-1.2.0/batches/drumline01.xy",
      import.meta.url,
    ),
  ),
);

describe("project compatibility gate", () => {
  it("opens a proven layout for editing", async () => {
    const result = await loadXYFile(new File([baseline], "blank.xy"));

    expect(result.kind).toBe("editable");
    expect(result.assessment.status).toBe("knownCompatible");
    expect(result.assessment.trackCount).toBe(16);
  });

  it("keeps an unknown firmware header read-only and byte exact", async () => {
    const unknown = baseline.slice();
    unknown[4] ^= 0xff;

    const result = await loadXYFile(new File([unknown], "future.xy"));

    expect(result.kind).toBe("diagnostic");
    if (result.kind === "diagnostic") {
      expect(result.assessment.status).toBe("unknownFirmware");
      expect(result.originalBytes).toEqual(unknown);
    }
  });

  it("opens OS 1.2.0 Drumline captures for editing", async () => {
    const result = await loadXYFile(new File([drumline01], "drumline01.xy"));

    expect(result.kind).toBe("editable");
    expect(result.assessment.status).toBe("knownCompatible");
    expect(result.assessment.headerVersion).toBe("09140786");
  });

  it("opens later OS 1.2.x point releases in the same header family", async () => {
    const later = drumline01.slice();
    later[6] = 0x0d;

    const result = await loadXYFile(new File([later], "later-1.2.xy"));

    expect(result.kind).toBe("editable");
    expect(result.assessment.headerVersion).toBe("09140d86");
  });

  it("can still force-open a newer firmware family for editing", async () => {
    const future = drumline01.slice();
    future[5] = 0x15;

    const result = await loadXYFile(new File([future], "future.xy"));
    expect(result.kind).toBe("diagnostic");
    if (result.kind !== "diagnostic") return;

    const opened = openUnverifiedForEditing(result);
    expect(opened.kind).toBe("editable");
    expect(opened.assessment.status).toBe("unknownFirmware");
    expect(opened.project.tracks.length).toBe(16);
  });
});

describe("compatibility after Edit sends notes back", () => {
  it("keeps an unverified project blocked from device transfer", () => {
    expect(statusAfterLinearImport(true, "unknownFirmware")).toBe(
      "unknownFirmware",
    );
  });

  it("clears the block for a new project built from the blank baseline", () => {
    expect(statusAfterLinearImport(false, "unknownFirmware")).toBe(
      "knownCompatible",
    );
  });
});
