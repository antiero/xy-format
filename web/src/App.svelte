<script lang="ts">
  import OpXyHardwareLauncher from "./components/OpXyHardwareLauncher.svelte";
  import LaunchGuidance from "./components/LaunchGuidance.svelte";
  import ConversionCounter from "./components/ConversionCounter.svelte";
  import MacAppNotice from "./components/MacAppNotice.svelte";
  import ProjectReadyPanel from "./components/ProjectReadyPanel.svelte";
  import ReadOnlyProjectPanel from "./components/ReadOnlyProjectPanel.svelte";
  import CreatedProjectWorkspace from "./components/CreatedProjectWorkspace.svelte";
  import SiteFooter from "./components/SiteFooter.svelte";
  import WorkflowTopbar from "./components/WorkflowTopbar.svelte";
  import { onMount } from "svelte";
  import {
    announceDisplayMessage,
    currentTickStore,
    displayMessageStore,
    dispatchProjectEdit,
    isPlayingStore,
    projectStore,
    setProjectFileName,
  } from "./stores/project";
  import {
    exportXYProjectBytes,
    normalizeXYFileName,
    xyProjectName,
  } from "./lib/xy/projectExporter";
  import {
    statusAfterLinearImport,
    type XYProjectCompatibilityStatus,
  } from "./lib/xy/projectCompatibility";
  import {
    loadXYFile,
    openUnverifiedForEditing,
    type XYFileLoadResult,
  } from "./lib/xy/projectLoader";
  import {
    exportActiveSongData,
    applyLinearSequenceEdits,
    buildLinearSequenceProject,
    applyLinearSequencePresets,
    presetCatalogJSON,
    type LinearSequencePayload,
  } from "./lib/xy/linearBridge";
  import type { XYProjectViewModel } from "./lib/xy/projectViewModel";
  import {
    loadMidiFileAsNewProject,
    type MidiImportOptions,
    type MidiImportSummary,
  } from "./lib/xy/midiImporter";
  import {
    midiImportNoteCount,
    projectNoteCount,
    type MidiImportNoteCountSource,
    type ProjectNoteCountSource,
  } from "./lib/xy/conversionStats";
  import { midiImportNeedsEditor } from "./lib/xy/midiImportWorkflow";
  import { validationCounts } from "./lib/xy/validation";
  import {
    bytesToBase64,
    publishNativeExport,
    type XYBuddyNativeExportPayload,
  } from "./lib/nativeBridge";
  import { isAppleClient, isXYBuddyNativeEmbed } from "./lib/embedMode";
  import { reportConvertedSteps } from "./lib/stats";

  type ReadyProjectExport = {
    filename: string;
    bytes: Uint8Array;
    sourceMidiFilename: string | null;
  };
  type LaunchImportState = "idle" | "processing";

  let xyFileInput: HTMLInputElement;
  let midiFileInput: HTMLInputElement;
  let loadError = "";
  let importSummary: MidiImportSummary | null = null;
  let dragging = false;
  let projectCreated = false;
  let importFileName = "";
  let projectFileName = "";
  let readyExport: ReadyProjectExport | null = null;
  let importedMidiFile: File | null = null;
  let midiImportOptions: MidiImportOptions = {};
  let midiSelectionUpdating = false;
  let launchImportState: LaunchImportState = "idle";
  let projectViewMode: "pattern" | "arrange" | "song" = "arrange";
  // Native transfer trusts this; force-opened unknown firmware stays blocked.
  let projectCompatibilityStatus: XYProjectCompatibilityStatus =
    "knownCompatible";
  let diagnosticProject: Extract<
    XYFileLoadResult,
    { kind: "diagnostic" }
  > | null = null;
  const isNativeEmbed = isXYBuddyNativeEmbed();
  const canShowMacCompanion = !isNativeEmbed && isAppleClient();

  const LAUNCH_IMPORT_THEATRE_MS = 920;

  onMount(() => {
    const handleDeviceSample = (event: Event) => {
      const custom = event as CustomEvent<{
        trackIndex: number;
        sampleName: string;
        samplePath: string;
        isDrum: boolean;
      }>;
      const detail = custom?.detail;
      if (!detail || !$projectStore) return;
      dispatchProjectEdit({
        type: "apply-device-sample",
        trackIndex: detail.trackIndex,
        sampleName: detail.sampleName,
        samplePath: detail.samplePath,
        isDrum: detail.isDrum,
      });
      announceDisplayMessage(
        `T${detail.trackIndex + 1}: ${detail.sampleName.toUpperCase()}`,
      );
    };

    window.addEventListener("xybuddy-apply-device-sample", handleDeviceSample);

    const importLinearSequence = async (
      payload: LinearSequencePayload,
    ): Promise<{ ok: boolean; error?: string }> => {
      try {
        const open = $projectStore;
        let edited: XYProjectViewModel;
        if (open && payload.scenes) {
          edited = applyLinearSequenceEdits(open, {
            tempoBPM: payload.tempoBPM,
            scenes: payload.scenes,
            notes: payload.notes,
          });
        } else {
          let baseline: Uint8Array;
          if (open) {
            baseline = open.imageProject.toBytes();
          } else {
            const res = await fetch(
              `${import.meta.env.BASE_URL}baselines/blank.xy`,
            );
            if (!res.ok) throw new Error("Could not load blank.xy baseline");
            baseline = new Uint8Array(await res.arrayBuffer());
          }
          edited = buildLinearSequenceProject(
            baseline,
            payload,
            payload.filename || (open?.fileName ?? "PianoRoll.xy"),
          );
        }
        const { project: nextProject, skipped } =
          await applyLinearSequencePresets(edited, payload.presetIdsByTrack);
        if (skipped.length > 0) {
          console.warn("Presets not applied:", skipped);
        }
        projectStore.set(nextProject);
        projectCompatibilityStatus = statusAfterLinearImport(
          Boolean(open),
          projectCompatibilityStatus,
        );
        projectFileName = xyProjectName(nextProject.fileName);
        projectCreated = true;
        currentTickStore.set(0);
        readyExport = null;
        void createReadyExport(false, true);
        announceDisplayMessage("PORTED TO ARRANGER", "ok");
        return { ok: true };
      } catch (err) {
        console.error("Failed to import linear sequence:", err);
        announceDisplayMessage("IMPORT FAILED", "error");
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    };

    const handleLinearImport = (event: Event) => {
      const payload = (event as CustomEvent<LinearSequencePayload>)?.detail;
      if (payload) void importLinearSequence(payload);
    };

    window.addEventListener(
      "xybuddy-import-linear-sequence",
      handleLinearImport,
    );

    const getActiveSongExportJSON = () => {
      return exportActiveSongData($projectStore);
    };

    (window as any).__xyBuddyExportActiveSong = getActiveSongExportJSON;
    (window as any).__xyBuddyPresetCatalog = presetCatalogJSON;
    (window as any).__xyBuddyImportLinearSequence = importLinearSequence;

    window.__xyBuddyNativeBridge?.setExportActiveSongDataHandler?.(() => {
      return getActiveSongExportJSON();
    });

    const handleRequestSongExport = () => {
      const json = getActiveSongExportJSON();
      (window as any).__xyBuddyExportActiveSong = () => json;
      window.dispatchEvent(
        new CustomEvent("xybuddy-active-song-response", { detail: json }),
      );
    };

    window.addEventListener(
      "xybuddy-request-song-export",
      handleRequestSongExport,
    );

    return () => {
      window.removeEventListener(
        "xybuddy-apply-device-sample",
        handleDeviceSample,
      );
      window.removeEventListener(
        "xybuddy-import-linear-sequence",
        handleLinearImport,
      );
      window.removeEventListener(
        "xybuddy-request-song-export",
        handleRequestSongExport,
      );
      window.__xyBuddyNativeBridge?.setExportActiveSongDataHandler?.(null);
      if (typeof window !== "undefined") {
        delete (window as any).__xyBuddyExportActiveSong;
        delete (window as any).__xyBuddyPresetCatalog;
        delete (window as any).__xyBuddyImportLinearSequence;
      }
    };
  });

  $: if (typeof window !== "undefined") {
    (window as any).__xyBuddyExportActiveSong = () =>
      exportActiveSongData($projectStore);
  }

  $: counts = $projectStore
    ? validationCounts($projectStore.validation)
    : { errors: 0, warnings: 0, info: 0 };

  function delay(milliseconds: number): Promise<void> {
    return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
  }

  function reportConvertedProjectNotes(project: ProjectNoteCountSource): void {
    // Anonymous aggregate community counter. Only transformed note counts leave
    // the browser; filenames, MIDI contents, and project bytes stay local.
    void reportConvertedSteps(projectNoteCount(project));
  }

  function reportConvertedMidiNotes(summary: MidiImportNoteCountSource): void {
    // Anonymous aggregate community counter. Only transformed note counts leave
    // the browser; filenames, MIDI contents, and project bytes stay local.
    void reportConvertedSteps(midiImportNoteCount(summary));
  }

  function optionsFromMidiSummary(
    summary: MidiImportSummary,
  ): MidiImportOptions {
    return {
      bpmOverride: summary.bpm,
      selectedTrackIds: summary.trackSelection?.selectedTrackIds,
      rangeStart16ths: summary.rangeStart16ths,
      rangeEnd16ths: summary.rangeEnd16ths,
      noteModes: Object.fromEntries(
        (summary.trackSelection?.tracks ?? []).map((track) => [
          track.id,
          track.noteMode,
        ]),
      ),
      presetIdsByTrack: Object.fromEntries(
        (summary.trackSelection?.tracks ?? []).map((track) => [
          track.id,
          track.presetId,
        ]),
      ),
    };
  }

  function showEditableProject(
    project: Extract<XYFileLoadResult, { kind: "editable" }>["project"],
    fileName: string,
    status: XYProjectCompatibilityStatus,
    message = `LOADED ${fileName}`,
  ) {
    diagnosticProject = null;
    projectStore.set(project);
    projectCompatibilityStatus = status;
    projectFileName = xyProjectName(project.fileName);
    projectCreated = true;
    importFileName = fileName;
    currentTickStore.set(0);
    reportConvertedProjectNotes(project);
    announceDisplayMessage(message, "ok");
  }

  function editUnverifiedProject() {
    if (!diagnosticProject) return;
    const source = diagnosticProject;
    try {
      const opened = openUnverifiedForEditing(source);
      showEditableProject(
        opened.project,
        source.fileName,
        opened.assessment.status,
        "UNVERIFIED FW",
      );
    } catch (error) {
      console.error(error);
      loadError =
        error instanceof Error
          ? error.message
          : "Could not open this .xy file for editing.";
      announceDisplayMessage("OPEN FAILED", "error");
    }
  }

  async function openXYFile(file: File) {
    loadError = "";
    importSummary = null;
    readyExport = null;
    importedMidiFile = null;
    midiImportOptions = {};
    midiSelectionUpdating = false;
    try {
      const result = await loadXYFile(file);
      if (result.kind === "diagnostic") {
        projectStore.set(null);
        diagnosticProject = result;
        importFileName = file.name;
        announceDisplayMessage("READ ONLY", "warn");
        return;
      }

      showEditableProject(result.project, file.name, result.assessment.status);
    } catch (error) {
      console.error(error);
      loadError =
        error instanceof Error
          ? error.message
          : "Could not parse this .xy file.";
      announceDisplayMessage("OPEN FAILED", "error");
    }
  }

  async function importMidiFile(file: File) {
    loadError = "";
    importSummary = null;
    readyExport = null;
    importedMidiFile = null;
    midiImportOptions = {};
    midiSelectionUpdating = false;
    diagnosticProject = null;
    announceDisplayMessage(`IMPORT ${file.name}`, "neutral");
    try {
      const result = await loadMidiFileAsNewProject(file);
      projectStore.set(result.project);
      projectCompatibilityStatus = "knownCompatible";
      importSummary = result.summary;
      importedMidiFile = file;
      midiImportOptions = optionsFromMidiSummary(result.summary);
      importFileName = file.name;
      projectFileName = xyProjectName(result.project.fileName);
      projectCreated = false;
      currentTickStore.set(0);
      isPlayingStore.set(false);
      announceDisplayMessage(
        `MIDI ${result.summary.importedNotes} NOTES`,
        "ok",
      );
    } catch (error) {
      console.error(error);
      loadError =
        error instanceof Error
          ? error.message
          : "Could not import this MIDI file.";
      announceDisplayMessage("IMPORT FAILED", "error");
    }
  }

  async function updateMidiTrackSelection(options: MidiImportOptions) {
    if (!importedMidiFile) return;

    loadError = "";
    readyExport = null;
    midiSelectionUpdating = true;
    isPlayingStore.set(false);
    currentTickStore.set(0);
    announceDisplayMessage(
      options.fitToCapacity ? "FITTING MIDI RANGE" : "UPDATING MIDI",
      "neutral",
    );

    try {
      const nextOptions = {
        ...midiImportOptions,
        ...options,
      };
      const result = await loadMidiFileAsNewProject(
        importedMidiFile,
        nextOptions,
      );
      projectStore.set(result.project);
      importSummary = result.summary;
      midiImportOptions = optionsFromMidiSummary(result.summary);
      projectFileName = xyProjectName(result.project.fileName);
      projectCreated = false;
      announceDisplayMessage(
        `MIDI ${result.summary.activeTracks.length} TRACKS`,
        "ok",
      );
    } catch (error) {
      console.error(error);
      loadError =
        error instanceof Error
          ? error.message
          : "Could not rebuild this MIDI selection.";
      announceDisplayMessage("TRACK UPDATE FAILED", "error");
    } finally {
      midiSelectionUpdating = false;
    }
  }

  async function handleSelectedFile(file: File) {
    const isLaunchImport = !$projectStore && !diagnosticProject;
    if (isLaunchImport) {
      launchImportState = "processing";
      announceDisplayMessage("READING FILE", "neutral");
      await delay(LAUNCH_IMPORT_THEATRE_MS);
    }

    if (file.name.toLowerCase().endsWith(".xy")) {
      await openXYFile(file);
    } else if (file.name.toLowerCase().includes(".mid")) {
      await importMidiFile(file);
    } else {
      loadError = "Please select a valid .xy or .mid file.";
      announceDisplayMessage("INVALID FILE", "error");
    }
    if (!$projectStore) launchImportState = "idle";
  }

  async function handleFileUpload(event: Event) {
    const target = event.target as HTMLInputElement;
    const file = target.files?.[0];
    if (file) await handleSelectedFile(file);
    target.value = "";
  }

  async function handleDrop(event: DragEvent) {
    event.preventDefault();
    dragging = false;
    const file = event.dataTransfer?.files?.[0];
    if (file) await handleSelectedFile(file);
  }

  function commitProjectFileName(publish = true): string {
    const filename = normalizeXYFileName(
      projectFileName || xyProjectName($projectStore?.fileName ?? ""),
    );
    projectFileName = xyProjectName(filename);
    setProjectFileName(filename);
    if (readyExport && readyExport.filename !== filename) {
      readyExport = { ...readyExport, filename };
      if (publish) publishReadyExport(readyExport);
    }
    return filename;
  }

  function nativeExportPayload(
    exportData: ReadyProjectExport,
  ): XYBuddyNativeExportPayload {
    return {
      filename: exportData.filename,
      base64Data: bytesToBase64(exportData.bytes),
      metadata: {
        sourceMidiFilename: exportData.sourceMidiFilename,
        generatorVersion: "xy-format web",
        xyFormatVersion: "live",
      },
      compatibilityStatus: projectCompatibilityStatus,
    };
  }

  function publishReadyExport(exportData: ReadyProjectExport): boolean {
    return publishNativeExport(nativeExportPayload(exportData));
  }

  async function createReadyExport(
    publishToNative: boolean,
    announceReady = true,
  ): Promise<ReadyProjectExport | null> {
    const project = $projectStore;
    if (!project) return null;
    const currentCounts = validationCounts(project.validation);
    if (
      currentCounts.errors > 0 &&
      !window.confirm(
        `Create this project with ${currentCounts.errors} validation error(s)?`,
      )
    ) {
      announceDisplayMessage("PROJECT CANCELLED", "warn");
      return null;
    }
    announceDisplayMessage("CREATING PROJECT", "neutral");
    const shouldReportMidiGeneratedProject =
      !!importedMidiFile && !!importSummary && !projectCreated;
    const filename = commitProjectFileName(false);
    const currentProject = $projectStore ?? project;
    readyExport = {
      filename,
      bytes: exportXYProjectBytes(currentProject),
      sourceMidiFilename: importFileName || null,
    };
    projectCreated = true;
    currentTickStore.set(0);
    if (shouldReportMidiGeneratedProject && importSummary) {
      reportConvertedMidiNotes(importSummary);
    }
    const published = publishToNative && publishReadyExport(readyExport);
    if (announceReady) {
      announceDisplayMessage(
        published ? "READY IN MAC APP" : "PROJECT READY",
        "ok",
      );
    }
    return readyExport;
  }

  async function burnMidiToSong() {
    const exportData = await createReadyExport(false, false);
    if (exportData) {
      announceDisplayMessage("SONG READY", "ok");
    }
  }

  function returnToMidiEditor() {
    if (!importedMidiFile || !importSummary) return;
    readyExport = null;
    projectCreated = false;
    currentTickStore.set(0);
    isPlayingStore.set(false);
    announceDisplayMessage("MIDI EDITOR", "neutral");
  }

  function rememberTempoOverride(tempoBpm: number) {
    readyExport = null;
    if (importedMidiFile) {
      midiImportOptions = { ...midiImportOptions, bpmOverride: tempoBpm };
      if (importSummary) importSummary = { ...importSummary, bpm: tempoBpm };
    }
  }

  async function downloadXYProject() {
    const exportData = await createReadyExport(false, false);
    if (!exportData) return;

    if (publishReadyExport(exportData)) {
      announceDisplayMessage("READY IN MAC APP", "ok");
      return;
    }

    const blob = new Blob([exportData.bytes as BlobPart], {
      type: "application/octet-stream",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = exportData.filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    announceDisplayMessage("DOWNLOAD STARTED", "ok");
  }
</script>

<main
  class="app-shell"
  class:launching={!$projectStore && !diagnosticProject}
  class:dragging
  on:dragover|preventDefault={() => (dragging = true)}
  on:dragleave={() => (dragging = false)}
  on:drop={handleDrop}
>
  <input
    type="file"
    accept=".xy,.mid,.midi"
    tabindex="-1"
    bind:this={xyFileInput}
    on:change={handleFileUpload}
    class="visually-hidden"
  />
  <input
    type="file"
    accept=".xy,.mid,.midi"
    tabindex="-1"
    bind:this={midiFileInput}
    on:change={handleFileUpload}
    class="visually-hidden"
  />

  {#if diagnosticProject}
    <ReadOnlyProjectPanel
      fileName={diagnosticProject.fileName}
      originalBytes={diagnosticProject.originalBytes}
      assessment={diagnosticProject.assessment}
      onClose={() => (diagnosticProject = null)}
      onEditAnyway={editUnverifiedProject}
    />
  {:else if $projectStore}
    <WorkflowTopbar
      project={$projectStore}
      {projectCreated}
      {projectViewMode}
      bind:projectFileName
      {importSummary}
      {counts}
      {midiSelectionUpdating}
      onProjectNameCommit={() => commitProjectFileName()}
      onDownloadProject={downloadXYProject}
      onTempoChange={rememberTempoOverride}
      onRefineMidi={importedMidiFile && importSummary?.trackSelection
        ? returnToMidiEditor
        : null}
      onReplaceMidi={() => midiFileInput.click()}
      onBurnMidiToSong={burnMidiToSong}
      onProjectViewModeChange={(mode) => (projectViewMode = mode)}
    />

    {#if projectCreated}
      <CreatedProjectWorkspace
        project={$projectStore}
        mode={projectViewMode}
        onTempoChange={rememberTempoOverride}
      />
    {:else}
      <ProjectReadyPanel
        project={$projectStore}
        {importSummary}
        {midiSelectionUpdating}
        onMidiTrackSelectionChange={updateMidiTrackSelection}
      />
    {/if}
  {:else}
    <section class="launch-surface" aria-label="OP-XY project launcher">
      <div class="launch-brand" aria-label="XY buddy">
        <span>xy buddy</span>
        unofficial op-xy project utility
      </div>

      <div class="launch-stack">
        <OpXyHardwareLauncher
          tempo={120}
          message={$displayMessageStore}
          {dragging}
          importState={launchImportState}
          onOpenXY={() => xyFileInput.click()}
          onImportMidi={() => midiFileInput.click()}
        />

        <LaunchGuidance />

        <ConversionCounter />

        {#if canShowMacCompanion}
          <MacAppNotice />
        {/if}
      </div>

      {#if loadError}
        <p class="load-error launch-error">{loadError}</p>
      {/if}

      <SiteFooter />
    </section>
  {/if}
</main>
