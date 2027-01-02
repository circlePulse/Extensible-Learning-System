<script lang="ts">
  import Markdown from "../../engine/app/parts/Markdown.svelte";
  import Picture from "../memory/Drawing.svelte";
  import type { Chart, Scene } from "./diagram.ts";
  import { memories, refusedAt } from "./memory.ts";
  let { chart, scenes, at, lines }: { chart: Chart; scenes: Scene[]; at: number; lines: (number | undefined)[] } = $props();
  const refused = $derived(refusedAt(chart, lines)), pictures = $derived(memories(scenes, refused));
</script>

<div class="memory">
  <!-- every note is laid out, so the picture below never moves -->
  <div class="notes">{#each scenes as s, i}<p class={{ on: i === at }} aria-live={i === at ? "polite" : undefined}><b class={{ refused: i >= refused }}>{i >= refused ? `Refused at line ${lines[refused]}` : `Memory after line ${lines[i]}`}</b> {#if s.memoryNote}<Markdown inline text={s.memoryNote} />{:else if i >= refused}The program never runs, so nothing in memory changes.{/if}</p>{/each}</div>
  <Picture scenes={pictures} {at} />
</div>

<style>
  .memory { margin-top: 20px } .notes { display: grid; margin-bottom: 11px; font-size: 15px; line-height: 1.5 } p { grid-area: 1 / 1; visibility: hidden } .on { visibility: visible }
  b { display: inline-block; margin-right: 5px; padding: 1px 9px; border-radius: 4px; font: 640 13.5px/21px var(--f); background: light-dark(#1c2022, #e6eae9); color: light-dark(#fff, #14181a) } .refused { background: var(--err) }
</style>
