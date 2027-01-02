<script module lang="ts">
  import type { Chart, Lane, Scene } from "./diagram.ts";
  // With memory below the program, the readings move into the panel with the note, so that both pictures stay close together.
  export const wanted = (scenes: Scene[]) => scenes.some(s => s.memory);
  export const borrower = (l: Lane) => l.borrows.length > 0;
  export { cross, mark };
</script>

<script lang="ts">
  import { readingsAt } from "./standing.ts";
  // What every lane says at this line, in words, and the key of the signs
  let { chart, code = "", line = 1, beside = false }: { chart: Chart; scenes: Scene[]; code?: string; line?: number; beside?: boolean } = $props();
  const rows = $derived(code.trimEnd().split("\n").length), clash = $derived(chart.clashes.find(k => k.line === line)), readings = $derived(readingsAt(chart, line));
  // everything a lane will ever say is laid out, so nothing moves when a longer sentence comes up
  const sayings = $derived(chart.lanes.map((_, i) => [...new Set(Array.from({ length: rows }, (_, n) => readingsAt(chart, n + 1)[i].text))]));
  const uses = $derived(new Set(chart.lanes.flatMap(l => l.uses.map(u => u.how))));
</script>

{#snippet mark(how: "read" | "change" | "move")}
  {#if how === "read"}<circle r="5" class="read" />{:else if how === "change"}<rect x="-5" y="-5" width="10" height="10" rx="1.5" class="change" transform="rotate(45)" />{:else}<path class="move" d="M-7 0H5M0 -5 5.500 0 0 5" />{/if}
{/snippet}
{#snippet cross()}<circle r="9.5" class="clash" /><path class="cross" d="M-4 -4l8 8m0 -8l-8 8" />{/snippet}

<div class={["readings", { beside }]}>
  <ul class="now" aria-hidden="true">
    {#each readings as r, i (r.lane.id)}<li class={[r.state, { borrower: borrower(r.lane) }]} data-reading={r.lane.id}><i></i><b>{r.lane.name}</b><span class="stack">{#each sayings[i] as text}<span class={{ on: text === r.text }}>{text}</span>{/each}</span></li>{/each}
    {#each chart.clashes as k}{#if k === (clash ?? chart.clashes[0])}<li class={["bad", { on: clash }]}><i></i><b>line {k.line}</b><span>not allowed during this borrow{k.code ? `, error ${k.code}` : ""}</span></li>{/if}{/each}
  </ul>
  <ul class="key">
    {#each ["read", "change", "move"] as const as how}{#if uses.has(how)}<li><svg viewBox="-9 -9 18 18" aria-hidden="true">{@render mark(how)}</svg>{{ read: "read here", change: "changed here", move: "moved here" }[how]}</li>{/if}{/each}
    {#if chart.clashes.length}<li><svg viewBox="-11 -11 22 22" aria-hidden="true">{@render cross()}</svg>clash here</li>{/if}
  </ul>
</div>

<style>
  .beside { padding-top: 44px } .beside .now li { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 0 9px } .beside .now li > span { grid-column: 2; line-height: 1.35 } .beside .now { gap: 9px }
  .read { fill: #14181a; stroke: #fff; stroke-width: 2.4 } .change { fill: #fff; stroke: #14181a; stroke-width: 1.6 } .move { fill: none; stroke: #fff; stroke-width: 2.6; stroke-linecap: round; stroke-linejoin: round }
  .clash { fill: #c42b17; stroke: #14181a; stroke-width: 1.6 } .cross { stroke: #fff; stroke-width: 2.8; stroke-linecap: round }
  .now { display: grid; gap: 4px; margin-top: 14px } .now li { display: flex; gap: 9px; align-items: baseline; font-size: 15px } .now b { font: 600 14px/1.4 var(--fm); font-stretch: 82%; white-space: nowrap; flex: none }
  .now i { flex: none; align-self: start; margin-top: 6px; width: 11px; height: 11px; border-radius: 50%; box-shadow: inset 0 0 0 2px var(--mut) } .now .free i, .now .read-only i { background: var(--own); box-shadow: none } .now .borrower.free i, .now .borrower.read-only i { background: #4b8df5 } .now .none, .now .ended, .now .moved, .now .spent { color: var(--mut) }
  .stack { display: grid } .stack > span { grid-area: 1 / 1 } .stack > :not(.on), .now .bad:not(.on) { visibility: hidden }
  .now .bad { color: var(--err); font-weight: 560 } .now .bad i { background: var(--err); box-shadow: none }
  .key { display: flex; flex-wrap: wrap; gap: 4px 18px; margin-top: 10px; font-size: 13px; color: var(--mut) } .key li { display: flex; gap: 6px; align-items: center } .key svg { position: static; width: 18px; height: 18px; padding: 1px; border-radius: 4px; background: var(--code) }
</style>
