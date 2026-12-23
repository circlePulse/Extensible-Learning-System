<script lang="ts">
  // A module as a row of jacks, one for each unit. A finished unit is patched through to the next one.
  // It repeats what the list of units says, so it is a shortcut for the mouse and hidden from screen readers.
  import type { UnitSummary } from "../api.ts";
  import { passed } from "../course.ts";
  import Cord from "./Cord.svelte";
  import Glyph from "./Glyph.svelte";
  import Socket from "./Socket.svelte";
  let { units, course, next, room }: { units: UnitSummary[]; course: string; next?: string; room: number } = $props();
  // The jacks move closer together when there are many, and go on in another row when that is not enough.
  const WIDE = 38, CLOSE = 30, ROW = 74;
  const rows = $derived(Math.ceil(units.length / Math.max(1, Math.floor(room / CLOSE)))), per = $derived(Math.ceil(units.length / rows)), gap = $derived(Math.min(WIDE, Math.floor(room / per)));
  const x = (i: number) => (i % per + .5) * gap, y = (i: number) => Math.floor(i / per) * ROW + 13;
  // from the end of one row, the cable runs back between the rows to the start of the next one
  const cable = (i: number) => (i + 1) % per ? `M${x(i)},${y(i)}C${x(i) + 3},${y(i) + 25} ${x(i + 1) - 3},${y(i) + 25} ${x(i + 1)},${y(i)}`
    : `M${x(i)},${y(i)}c14,1 20,8 20,24v8c0,17 -7,22 -22,22H${gap / 2}c${-gap / 2 - 5},0 ${-gap / 2 - 5},18 0,20`;
  const plugged = (i: number) => passed(units[i]) || passed(units[i - 1]);
</script>

<div class="strip" aria-hidden="true" style:grid-template-columns="repeat({per}, {gap}px)">
  {#each units as u, i (u.id)}
    <a href="#/{course}/unit/{u.id}" tabindex="-1" title="{u.title} ({u.label})" class={{ next: u.id === next, review: u.status === "review", held: u.check !== "passed" }}><i class={["jack", { taken: plugged(i) }]}></i><Glyph type={u.type} size={14} /></a>
  {/each}
  <svg width={per * gap} height={rows * ROW - 14}>
    {#each units as u, i (u.id)}{#if plugged(i)}<Socket cx={x(i)} cy={y(i)} r={12.3} />{/if}{/each}
    {#each units as u, i (u.id)}
      {#if passed(u) && i < units.length - 1}<g class="patched" style:--i={i}><Cord d={cable(i)} core="var(--cord)" width={5} dash={u.status === "skipped" ? "1 8" : undefined} /></g>{/if}
    {/each}
    {#each units as u, i (u.id)}{#if plugged(i)}<circle cx={x(i)} cy={y(i)} r={u.status === "done" ? 8.5 : 4} />{/if}{#if u.status === "done"}<path class="tick" d="m{x(i) - 3.7},{y(i) + .2} 2.6,2.8 4.8,-5.6" />{/if}{/each}
  </svg>
</div>

<style>
  .strip { position: relative; display: grid; gap: 14px 0 }
  a { display: flex; flex-direction: column; justify-content: space-between; align-items: center; height: 60px; color: var(--mut); border-radius: 8px } a:hover { color: var(--ink); background: light-dark(#0b10130f, #ffffff12) }
  .jack { width: 26px; height: 26px; border-radius: 50%; background: radial-gradient(circle, #07090a 0 5px, #3c4447 5.6px 6.4px, light-dark(#b9c2c5, #6b7579) 7px 9.4px, light-dark(#87929a, #454d51) 10px 12px, #0000 12.6px) }
  .strip { --ring: light-dark(#b9c2c5, #6b7579); --rim: light-dark(#87929a, #454d51) } .taken { background: none } .next .jack { box-shadow: 0 0 0 3px var(--own); animation: wait 2.4s ease-in-out infinite } .review .jack { box-shadow: 0 0 0 3px var(--bor) } .held .jack { box-shadow: 0 0 0 3px var(--err) }
  @keyframes wait { 50% { box-shadow: 0 0 0 3px var(--own), 0 0 0 7px #ff5f1f2e } }
  svg { position: absolute; inset: 0; pointer-events: none; overflow: visible }
  circle { fill: var(--cord); stroke: #14181a; stroke-width: 1.5 } .tick { fill: none; stroke: #14181a; stroke-width: 2.1; stroke-linecap: round; stroke-linejoin: round }
  .patched { animation: hang .5s calc(var(--i) * 45ms) var(--out) both } @keyframes hang { from { opacity: 0; translate: 0 -6px } }
</style>
