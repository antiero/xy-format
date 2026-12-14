import { ImageProject } from "./image_writer";
import {
  buildProjectViewModel,
  type XYProjectViewModel,
} from "./projectViewModel";
import {
  assessXYProject,
  type XYProjectCompatibilityAssessment,
} from "./projectCompatibility";

export type XYFileLoadResult =
  | {
      kind: "editable";
      project: XYProjectViewModel;
      assessment: XYProjectCompatibilityAssessment;
    }
  | {
      kind: "diagnostic";
      fileName: string;
      originalBytes: Uint8Array;
      assessment: XYProjectCompatibilityAssessment;
    };

export async function loadXYFile(file: File): Promise<XYFileLoadResult> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const assessment = await assessXYProject(bytes);
  if (assessment.status !== "knownCompatible") {
    return {
      kind: "diagnostic",
      fileName: file.name,
      originalBytes: bytes,
      assessment,
    };
  }

  const imageProject = ImageProject.fromBytes(bytes);
  return {
    kind: "editable",
    project: buildProjectViewModel(imageProject, file.name, undefined, false),
    assessment,
  };
}

/**
 * Explicit user override: open a project whose firmware layout is not yet
 * verified. The original header is kept, so exports carry the same firmware
 * stamp. Opaque bytes are edited in place, but fields new to that firmware are
 * unmapped and device behaviour is untested.
 */
export function openUnverifiedForEditing(
  result: Extract<XYFileLoadResult, { kind: "diagnostic" }>,
): Extract<XYFileLoadResult, { kind: "editable" }> {
  const imageProject = ImageProject.fromBytes(result.originalBytes);
  return {
    kind: "editable",
    project: buildProjectViewModel(
      imageProject,
      result.fileName,
      undefined,
      false,
    ),
    assessment: result.assessment,
  };
}

export function loadXYBytes(
  bytes: Uint8Array,
  fileName = "project.xy",
): XYProjectViewModel {
  const imageProject = ImageProject.fromBytes(bytes);
  return buildProjectViewModel(imageProject, fileName, undefined, false);
}
