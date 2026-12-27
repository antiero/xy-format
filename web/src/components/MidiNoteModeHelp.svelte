<script lang="ts">
  import OpXyKeyboardGuide from "./OpXyKeyboardGuide.svelte";

  let triggerElement: HTMLButtonElement;
  let dialogElement: HTMLDialogElement;

  function closeFromBackdrop(event: MouseEvent) {
    if (event.target === dialogElement) dialogElement.close();
  }
</script>

<button
  bind:this={triggerElement}
  type="button"
  aria-haspopup="dialog"
  on:click={() => dialogElement.showModal()}>Drums or melody?</button
>

<dialog
  bind:this={dialogElement}
  aria-labelledby="note-mode-help-title"
  on:click={closeFromBackdrop}
  on:close={() => triggerElement?.focus()}
>
  <div class="content">
    <header>
      <h2 id="note-mode-help-title">Drums or melody?</h2>
      <button type="button" on:click={() => dialogElement.close()}>Close</button
      >
    </header>

    <section>
      <h3>Drums</h3>
      <p>
        Moves standard MIDI drum notes to OP-XY's drum keys. A kick on MIDI note
        36 (C1 in Logic and Ableton Live) moves to the low F key. Keys ringed in
        orange show the main MIDI note that moves there.
      </p>
      <OpXyKeyboardGuide mode="drums" />
    </section>

    <section>
      <h3>Melody</h3>
      <p>
        Keeps every note as it is in the file. Use it for bass, chords, leads,
        and drums already written for OP-XY.
      </p>
      <OpXyKeyboardGuide mode="melody" />
    </section>

    <p class="footnote">
      Drum sounds shown are from OP-XY's Boop kit. Other kits can differ.
    </p>
  </div>
</dialog>

<style>
  dialog {
    box-sizing: border-box;
    width: min(780px, calc(100vw - 16px));
    max-height: calc(100dvh - 16px);
    margin: auto;
    padding: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    border: 1px solid #4b4b4b;
    border-radius: 10px;
    background: #1d1d1d;
    color: #ededed;
    box-shadow: 0 18px 60px rgb(0 0 0 / 0.58);
  }

  dialog::backdrop {
    background: rgb(0 0 0 / 0.55);
  }

  .content {
    display: grid;
    gap: 20px;
    padding: 16px 20px 18px;
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  h2,
  h3,
  p {
    margin: 0;
  }

  h2 {
    font-size: 17px;
    font-weight: 650;
  }

  h3 {
    font-size: 13px;
    font-weight: 650;
  }

  section {
    display: grid;
    gap: 8px;
  }

  p {
    max-width: 68ch;
    color: #b8b8b8;
    font-size: 12px;
    line-height: 1.45;
  }

  .footnote {
    color: #929292;
    font-size: 11px;
  }

  @media (max-width: 700px) {
    .content {
      padding: 12px;
    }
  }
</style>
