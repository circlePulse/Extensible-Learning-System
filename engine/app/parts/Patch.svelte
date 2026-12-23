<script lang="ts">
  // The cable at the end of a unit. It hangs loose until the unit is finished, and then plugs itself into the next one.
  import { onDestroy, untrack } from "svelte";
  import { path, Ropes, type Wanted } from "../ropes.svelte.ts";
  import Cord from "./Cord.svelte";
  let { done, skipped = false, cord }: { done: boolean; skipped?: boolean; cord: string } = $props(); // skipped: the way on is open, but nothing went through here
  const loose: [number, number] = [52, 26], home: [number, number] = [112, 14];
  const ropes = new Ropes<Wanted>();
  let first = true, sent = $state(0);
  $effect(() => { const d = done; untrack(() => { ropes.set([{ key: "c", a: [14, 14], b: d ? home : loose, slack: d ? .75 : .45 }], !first); if (d && !first) sent++; }); first = false; });
  onDestroy(() => ropes.stop());
</script>

<svg viewBox="0 0 126 48" width="126" height="48" aria-hidden="true" class={{ done: done && !skipped }}>
  {#each [14, 112] as x}<circle class="ring" cx={x} cy="14" r="9" /><circle class="hole" cx={x} cy="14" r="5" />{/each}
  {#each ropes.all as r (r.key)}
    <Cord d={path(r)} core={cord} width={5.5} dash={skipped ? "1 8" : undefined} pulse={skipped ? undefined : sent} />
    <circle class="plug" cx={r.a[0]} cy={r.a[1]} r="6" style:fill={cord} /><circle class="plug" cx={r.b[0]} cy={r.b[1]} r="6" style:fill={cord} />
  {/each}
</svg>

<style>
  svg { flex: none; overflow: visible } .ring { fill: light-dark(#9aa5a9, #59656a); stroke: light-dark(#7d888d, #363f43); stroke-width: 1.5; transition: stroke .3s .5s, stroke-width .3s .5s } .hole { fill: #07090a } .plug { stroke: #14181a; stroke-width: 1.5 }
  .done .ring:nth-of-type(3) { stroke: var(--ok); stroke-width: 3 }
</style>
