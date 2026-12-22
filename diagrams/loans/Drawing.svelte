<script module lang="ts">
  export const showsCode = true;
</script>

<script lang="ts">
  import CodeView from "../../engine/app/parts/CodeView.svelte";
  import Cord from "../../engine/app/parts/Cord.svelte";
  import type { Chart, Lane } from "./diagram.ts";
  import { standing, type Standing } from "./standing.ts";
  let { chart, code = "", language, line = 1 }: { chart: Chart; code?: string; language: string; line?: number } = $props();

  const ROW = 28;
  let width = $state(760);
  const WIDE = $derived(width < 520 ? 54 : 78);
  const rows = $derived(code.trimEnd().split("\n").length);
  const y = (n: number) => (n - .5) * ROW, x = (id: string) => (chart.lanes.findIndex(l => l.id === id) + .5) * WIDE;
  const borrower = (l: Lane) => l.borrows.length > 0;
  // A lane is drawn from the same reading that the course check compares with the compiler, one stretch per line.
  const lanes = $derived(chart.lanes.map(lane => {
    const parts: { from: number; to: number; state: Standing }[] = [];
    for (let n = lane.from; n < lane.to; n++) {
      const { state } = standing(chart, lane, n), last = parts.at(-1);
      if (last?.state === state) last.to = n + 1; else parts.push({ from: n, to: n + 1, state });
    }
    return { lane, parts };
  }));
  const loans = $derived(chart.lanes.flatMap(l => l.borrows.map((b, i) => ({ ...b, by: l.id, key: `${l.id}-${i}` }))));
  function cord(from: number, to: number, at: number) { return `M${from} ${at}Q${(from + to) / 2} ${at + 13} ${to} ${at}`; }

  const names = (ids: string[]) => [...new Set(ids)].map(id => chart.lanes.find(l => l.id === id)!.name).join(" and ");
  const clash = $derived(chart.clashes.find(k => k.line === line));
  const readings = $derived(chart.lanes.map(lane => {
    const { state, loans } = standing(chart, lane, line), to = names(loans.map(b => b.by.id));
    const text = {
      "none": "not there yet", "free": borrower(lane) ? `borrows ${names(lane.borrows.filter(b => b.from <= line && line < b.to).map(b => b.of))}` : "free to use",
      "read-only": `lent to ${to}: can be read, not changed`, "locked": `lent to ${to} for changes: can't be used`,
      "spent": "not used again, so its loan is over", "moved": "given away", "ended": "ended",
    }[state];
    return { lane, state, text };
  }));
  const words = $derived(`Line ${line}. ${readings.map(r => `${r.lane.name}: ${r.text}`).join(". ")}.${clash ? ` Clash between ${names(clash.lanes)}.` : ""}`);
  const uses = $derived(new Set(chart.lanes.flatMap(l => l.uses.map(u => u.how))));
</script>

{#snippet mark(how: "read" | "change" | "move")}
  {#if how === "read"}<circle r="5" class="read" />{:else if how === "change"}<rect x="-5" y="-5" width="10" height="10" rx="1.5" class="change" transform="rotate(45)" />{:else}<path class="move" d="M-7 0H5M0 -5 5.500 0 0 5" />{/if}
{/snippet}

<div class="loans" bind:clientWidth={width}>
  <div class="board" style:--lanes="{chart.lanes.length * WIDE}px">
    <div class="names">{#each chart.lanes as l (l.id)}<div><b class={{ borrower: borrower(l) }}>{l.name}</b>{#if l.type}<span>{l.type}</span>{/if}</div>{/each}</div>
    <div class="program"><CodeView {code} {language} {line} label="Program" /></div>
    <div class="lanes" role="img" aria-label={words} style:height="{rows * ROW + 24}px">
      <div class={["bar", { bad: clash }]} style:translate="0 {(line - 1) * ROW}px"></div>
      <!-- only what has happened so far is uncovered -->
      <div class="shown" style:clip-path="inset(-12px 0 {(rows - line) * ROW}px 0)" data-uncovered>
        {#each lanes as { lane, parts } (lane.id)}
          {#each parts as p}<i class={["part", p.state, { borrower: borrower(lane) }]} data-part="{lane.id} {p.from}-{p.to} {p.state}" style:left="{x(lane.id)}px" style:top="{y(p.from)}px" style:height="{(p.to - p.from) * ROW}px"></i>{/each}
        {/each}
        <svg aria-hidden="true">
          {#each loans as b (b.key)}
            <g data-loan="{b.of}>{b.by}"><Cord d={cord(x(b.of), x(b.by), y(b.from))} core="#4b8df5" width={b.kind === "exclusive" ? 8 : 5} pulse={line === b.from ? b.key : undefined} />
              {#if b.kind === "exclusive"}<path class="stripe" d={cord(x(b.of), x(b.by), y(b.from))} />{/if}
              <circle class="plug" cx={x(b.of)} cy={y(b.from)} r="5" /><circle class="plug" cx={x(b.by)} cy={y(b.from)} r="5" /></g>
            {#if b.to > b.from}<path class="back" d="M{x(b.by)} {y(b.to)}H{x(b.of)}" />{/if}
          {/each}
          {#each chart.lanes as l (l.id)}
            {#if !borrower(l)}<circle class="start" cx={x(l.id)} cy={y(l.from)} r="7" />{/if}
            {#each l.uses as u}<g class="mark" transform="translate({x(l.id)} {y(u.line)})">{@render mark(u.how)}</g>{/each}
            {#if !l.uses.some(u => u.how === "move" && u.line === l.to)}<path class="end" d="M{x(l.id) - 8} {y(l.to)}h16" />{/if}
          {/each}
          {#each chart.clashes as k}{#each new Set(k.lanes) as id}<path class="clash" d="M{x(id) - 7} {y(k.line) - 7}l14 14m0 -14l-14 14" />{/each}{/each}
        </svg>
      </div>
    </div>
  </div>
  <ul class="now" aria-hidden="true">
    {#each readings as r (r.lane.id)}<li class={[r.state, { borrower: borrower(r.lane) }]} data-reading={r.lane.id}><i></i><b>{r.lane.name}</b><span>{r.text}</span></li>{/each}
    {#if clash}<li class="bad"><i></i><b>line {clash.line}</b><span>the loan forbids this{clash.code ? `, error ${clash.code}` : ""}</span></li>{/if}
  </ul>
  <ul class="key">
    {#each ["read", "change", "move"] as const as how}{#if uses.has(how)}<li><svg viewBox="-9 -9 18 18" aria-hidden="true">{@render mark(how)}</svg>{{ read: "read here", change: "changed here", move: "given away here" }[how]}</li>{/if}{/each}
  </ul>
</div>

<style>
  .board { display: grid; grid-template-columns: minmax(0, 1fr) var(--lanes); gap: 0 8px; align-items: end }
  .names { grid-column: 2; display: flex; padding-bottom: 7px } .names > div { flex: 1; text-align: center; line-height: 1.3; overflow-wrap: anywhere }
  .names b { font: 640 14px/1.3 var(--fm); font-stretch: 82%; box-shadow: 0 3px var(--own) } .names .borrower { box-shadow: 0 3px #4b8df5 } .names span { display: block; margin-top: 5px; font-size: 12.5px; color: var(--mut) }
  .program { grid-column: 1 } .lanes { grid-column: 2; position: relative; padding: 12px 0; background: var(--code); border-radius: 8px; box-shadow: inset 0 3px 7px #000a, 0 1px var(--shine); overflow: hidden }
  .bar { position: absolute; inset: 12px 0 auto; height: 28px; background: var(--hl); transition: translate .32s var(--out), background .2s } .bar.bad { background: #6b2217 }
  .shown { position: absolute; inset: 12px 0; transition: clip-path .4s var(--out) } svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible }
  .part { position: absolute; width: 16px; margin-left: -8px; background: var(--own); box-shadow: inset 2px 0 #fff5, inset -2px 0 #0003 } .part.borrower { background: #4b8df5 }
  /* a value that is lent keeps only its outline: thin while it can still be read, crossed out while it can't be used at all */
  .part.read-only { background: color-mix(in srgb, var(--own) 34%, var(--code)); box-shadow: inset 0 0 0 2px var(--own) } .part.locked { background: repeating-linear-gradient(-45deg, #0000 0 4px, #7d8689 4px 6px); box-shadow: inset 0 0 0 2px #7d8689 }
  .part.borrower.read-only { background: color-mix(in srgb, #4b8df5 34%, var(--code)); box-shadow: inset 0 0 0 2px #4b8df5 }
  .part.spent { width: 0; margin-left: -1px; border-left: 2.5px dotted #7d8689; background: none; box-shadow: none }
  .plug { fill: #4b8df5; stroke: #14181a; stroke-width: 1.6 } .start { fill: var(--own); stroke: #14181a; stroke-width: 1.6 } .stripe { fill: none; stroke: #fff; stroke-width: 2; opacity: .8; stroke-linecap: round }
  .back { stroke: #8fb8fb; stroke-width: 2; stroke-dasharray: 3 4 } .end { stroke: var(--cink); stroke-width: 3; stroke-linecap: round }
  .read { fill: #14181a; stroke: #fff; stroke-width: 2.4 } .change { fill: #fff; stroke: #14181a; stroke-width: 1.6 } .move { fill: none; stroke: #fff; stroke-width: 2.6; stroke-linecap: round; stroke-linejoin: round }
  .mark { filter: drop-shadow(0 0 2px #000) } .clash { stroke: #ff6a4d; stroke-width: 5; stroke-linecap: round; paint-order: stroke; filter: drop-shadow(0 0 2px #000) }
  .now { display: grid; gap: 4px; margin-top: 14px } .now li { display: flex; gap: 9px; align-items: baseline; font-size: 15px } .now b { font: 600 14px/1.4 var(--fm); font-stretch: 82%; white-space: nowrap }
  .now i { flex: none; align-self: center; width: 11px; height: 11px; border-radius: 50%; box-shadow: inset 0 0 0 2px var(--mut) } .now .free i, .now .read-only i { background: var(--own); box-shadow: none } .now .borrower.free i, .now .borrower.read-only i { background: #4b8df5 } .now .none, .now .ended, .now .moved, .now .spent { color: var(--mut) }
  .now .bad { color: var(--err); font-weight: 560 } .now .bad i { background: var(--err); box-shadow: none }
  .key { display: flex; flex-wrap: wrap; gap: 4px 18px; margin-top: 10px; font-size: 13px; color: var(--mut) } .key li { display: flex; gap: 6px; align-items: center } .key svg { position: static; width: 18px; height: 18px; padding: 1px; border-radius: 4px; background: var(--code) }
  @media (max-width: 640px) { .names b { font-size: 12.5px } .names span { display: none } }
</style>
