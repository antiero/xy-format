import { isDrumTrackIndex } from "./drumMidi";
import type {
  MidiTrackSelectionOption,
  MidiTrackSelectionSummary,
} from "./midiImporter";

type MidiEditorTrackSelection = Pick<
  MidiTrackSelectionSummary,
  | "isSelectionRecommended"
  | "rangeStart16ths"
  | "rangeEnd16ths"
  | "sourceTotal16ths"
  | "maxInstrumentTracks"
> & {
  tracks: Array<
    Pick<MidiTrackSelectionOption, "isDrum" | "assignedOpXyTracks">
  >;
};

export function midiImportNeedsEditor(
  summary: { trackSelection: MidiEditorTrackSelection | null } | null,
): boolean {
  const selection = summary?.trackSelection;
  return (
    !!selection &&
    (selection.isSelectionRecommended ||
      selection.tracks.some(
        (track) =>
          // The editor shows parts that were left out...
          track.assignedOpXyTracks.length === 0 ||
          // ...and is where a part is set to import as drums or melody.
          track.isDrum ||
          track.assignedOpXyTracks.some(isDrumTrackIndex),
      ) ||
      selection.rangeStart16ths > 0 ||
      selection.rangeEnd16ths < selection.sourceTotal16ths ||
      selection.tracks.length > selection.maxInstrumentTracks)
  );
}
