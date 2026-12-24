<script lang="ts">
  // The part of a verdict that says how far each function is. It stands on the display. The tests themselves are in Tests.
  import type { TestReport } from "../../types.ts";
  import { count, groupsOf } from "../groups.ts";
  import Meter from "./Meter.svelte";
  let { report }: { report: TestReport } = $props();
  const groups = $derived(groupsOf(report));
</script>

{#if groups.length}
  <ul class="score">
    {#each groups as g (g.name)}
      <li data-score={g.name}><b aria-hidden="true">{g.state === "done" ? "✓" : ""}</b><span>{g.name}</span><i><Meter value={g.good} total={g.total} /></i><em>{count(g)}</em></li>
    {/each}
  </ul>
{/if}

<style>
  .score { display: grid; grid-template-columns: 16px minmax(0, 1fr) fit-content(38%) auto; gap: 0 14px; margin-top: 12px; padding-top: 8px; border-top: 1px solid color-mix(in srgb, currentColor 30%, #0000) }
  li { display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; align-items: center; min-height: 30px }
  b { font-size: 17px; line-height: 1 } span { overflow-wrap: anywhere } em { font-style: normal; text-align: right; white-space: nowrap }
  i { min-width: 0 } i :global(.meter) { --each: 20px; --lit: currentColor; --unlit: #0000; gap: 3px; justify-content: flex-end }
  i :global(.meter i) { flex: 0 1 var(--each); width: var(--each); box-shadow: inset 0 0 0 1.5px currentColor; opacity: .55 } i :global(.meter .good) { opacity: 1 }
  @container (max-width: 520px) { i { display: none } .score { grid-template-columns: 16px minmax(0, 1fr) auto } }
</style>
