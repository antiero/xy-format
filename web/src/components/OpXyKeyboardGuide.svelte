<script lang="ts">
  import { OP_XY_KEYS } from "../lib/xy/opXyKeyboard";

  export let mode: "drums" | "melody";

  const octaves = [OP_XY_KEYS.slice(0, 12), OP_XY_KEYS.slice(12)];
  // Half-key columns: white keys sit side by side, black keys between them.
  const COLUMNS = [1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13];
</script>

<div class="keyboard" class:drums={mode === "drums"}>
  {#each octaves as keys}
    <ol>
      {#each keys as key, index (key.midiNote)}
        <li
          class:black={key.isBlack}
          class:target={mode === "drums" && key.gmNote !== undefined}
          style={`grid-column: ${COLUMNS[index]} / span 2;`}
        >
          {#if mode === "drums"}
            <span class="visually-hidden">{key.noteName}:</span>
            <strong>{key.drum}</strong>
            {#if key.gmNote !== undefined}
              <small
                ><span class="visually-hidden">from MIDI note</span>
                {key.gmNote}</small
              >
            {/if}
          {:else}
            <strong>{key.noteName}</strong>
          {/if}
        </li>
      {/each}
    </ol>
  {/each}
</div>

<style>
  .keyboard {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  ol {
    display: grid;
    grid-template-columns: repeat(14, minmax(0, 1fr));
    grid-template-rows: auto auto;
    row-gap: 4px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  li {
    display: flex;
    flex-direction: column;
    grid-row: 2;
    align-items: center;
    justify-content: center;
    box-sizing: border-box;
    aspect-ratio: 1;
    margin: 0 2px;
    border: 1px solid #d8d8d4;
    border-radius: 50%;
    background: #d8d8d4;
    color: #101010;
    text-align: center;
  }

  li.black {
    grid-row: 1;
    border-color: #6a6a6a;
    background: #0a0a0a;
    color: #f2f2f2;
  }

  li.target {
    box-shadow: 0 0 0 2px #d9532f;
  }

  strong {
    font-size: 14px;
    font-weight: 650;
    line-height: 1.05;
  }

  .drums strong {
    font-size: 9px;
    letter-spacing: -0.02em;
  }

  small {
    margin-top: 1px;
    font-size: 9px;
    font-variant-numeric: tabular-nums;
    line-height: 1;
    opacity: 0.75;
  }

  @media (max-width: 700px) {
    .keyboard {
      grid-template-columns: minmax(0, 1fr);
      gap: 10px;
    }

    .drums strong {
      font-size: 8.5px;
    }
  }
</style>
