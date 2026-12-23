<script lang="ts">
  import Cord from "../../engine/app/parts/Cord.svelte";
  import { still } from "../../engine/app/ropes.svelte.ts";
  import type { Chart, Place, Scene } from "./diagram.ts";
  import { follow, type Item } from "./flow.ts";
  let { chart, scenes, at }: { chart: Chart; scenes: Scene[]; at: number } = $props();

  const CHIP = 28, GAP = 6, HEAD = 40, STRIP = 24, PIPE = 46, PAD = 10; // heights, and the space between and around
  let width = $state(480);
  const moments = $derived(follow(chart, scenes).moments), now = $derived(moments[at]), nameOf = (id: string) => chart.places.find(p => p.id === id)!.name;
  const into = (id: string) => chart.pipes.filter(p => p[1] === id).map(p => p[0]), outOf = (id: string) => chart.pipes.filter(p => p[0] === id).map(p => p[1]);

  // ---- places stand in rows, each below everything that leads to it
  const rank = $derived.by(() => { const all = new Map<string, number>(), of = (id: string): number => { if (!all.has(id)) all.set(id, Math.max(-1, ...into(id).map(of)) + 1); return all.get(id)!; }; for (const p of chart.places) of(p.id); return all; });
  const ranks = $derived(Array.from({ length: Math.max(...rank.values()) + 1 }, (_, r) => chart.places.filter(p => rank.get(p.id) === r)));
  const values = $derived(moments.flatMap(m => m.items.map(x => x.value.length + (x.was ? x.was.length + 1 : 0))));
  const cardWide = $derived(Math.min(460, (width - 24) / Math.max(...ranks.map(r => r.length)) - 12)), beside = $derived(cardWide >= 330); // the name beside what is in the place, or above it
  const slots = $derived((beside ? cardWide * .6 : cardWide) - 2 * PAD), chip = $derived(Math.min(slots, Math.max(38, 20 + 8.4 * Math.max(1, ...values)))), each = $derived(Math.max(1, Math.floor((slots + GAP) / (chip + GAP))));
  const here = (m: (typeof moments)[number], id: string) => m.items.filter(x => x.at === id && !x.gone), gone = (m: (typeof moments)[number], id: string) => m.items.filter(x => x.at === id && x.gone);
  // everything that a place will ever need is laid out from the start, so nothing jumps
  const cards = $derived.by(() => {
    let y = PAD;
    const all = new Map<string, { place: Place; x: number; y: number; height: number; holds: number; drops: boolean; says: string[]; top: number }>();
    for (const row of ranks) {
      const made = row.map((place, i) => {
        const holds = Math.max(place.room ?? 1, ...moments.map(m => here(m, place.id).length)), drops = moments.some(m => gone(m, place.id).length), says = [...new Set(moments.flatMap(m => m.says[place.id] ?? []))];
        const body = Math.ceil(holds / each) * (CHIP + GAP) - GAP, height = 2 * PAD + (beside ? Math.max(HEAD, body) : HEAD + body) + (says.length ? STRIP : 0) + (drops ? STRIP : 0);
        return { place, x: (width - row.length * (cardWide + 12) + 12) / 2 + i * (cardWide + 12), y, height, holds, drops, says, top: beside ? PAD + (Math.max(HEAD, body) - body) / 2 : PAD + HEAD };
      });
      const tallest = Math.max(...made.map(c => c.height));
      for (const c of made) all.set(c.place.id, { ...c, height: tallest });
      y += tallest + PIPE;
    }
    return { all, height: y - PIPE + PAD };
  });
  const slot = (id: string, n: number): [number, number] => { const c = cards.all.get(id)!; return [c.x + (beside ? cardWide * .4 : 0) + PAD + n % each * (chip + GAP), c.y + c.top + Math.floor(n / each) * (CHIP + GAP)]; };
  const strip = (id: string) => { const c = cards.all.get(id)!; return c.y + c.height - PAD - STRIP + 4; };

  // ---- pipes: from the bottom of one place to the top of another
  const pipes = $derived(chart.pipes.map(([from, to]) => {
    const a = cards.all.get(from)!, b = cards.all.get(to)!, outs = outOf(from), ins = into(to);
    const x1 = a.x + cardWide * (outs.indexOf(to) + 1) / (outs.length + 1), x2 = b.x + cardWide * (ins.indexOf(from) + 1) / (ins.length + 1), y1 = a.y + a.height, y2 = b.y, mid = (y1 + y2) / 2;
    const sources = chart.places.filter(p => p.role === "source"), color = `var(--cord-${sources.length > 1 && sources.some(s => s.id === from) ? sources.findIndex(s => s.id === from) % 6 + 1 : 3})`;
    return { from, to, color, x1, x2, y1, y2, down: `M${x1} ${y1}C${x1} ${mid} ${x2} ${mid} ${x2} ${y2}`, up: `M${x2} ${y2}C${x2} ${mid} ${x1} ${mid} ${x1} ${y1}`, middle: [(x1 + x2) / 2, mid] as [number, number] };
  }));

  // ---- what happens in a step is shown one thing after another, within a second
  const order = $derived(new Map(scenes[at].does.map((h, i) => [h, i * Math.min(.2, .4 / scenes[at].does.length)] as const)));
  const when = (test: (h: Scene["does"][number]) => boolean) => { const h = scenes[at].does.findLast(test); return h ? order.get(h)! : 0; };
  const moving = (x: Item) => when(h => "item" in h && h.item === x.id && h.does !== "change");
  const spots = $derived(now.items.map(x => { const all = (x.gone ? gone : here)(now, x.at), n = all.indexOf(x), [left, top] = x.gone ? [cards.all.get(x.at)!.x + PAD, strip(x.at)] : slot(x.at, n); return { x, left, top, hidden: x.gone, delay: moving(x) }; }));
  // An item that is made in this step starts where it is made, and stops at every place on its way
  function arrive(node: Element, { x: item, left, top }: { x: Item; left: number; top: number }) {
    const mine = scenes[at].does.filter(h => "item" in h && h.item === item.id && h.does !== "change");
    if (still() || mine[0]?.does !== "make") return { duration: 0 };
    const stops = mine.map((h, i) => i === mine.length - 1 ? [left, top] : slot(h.does === "make" ? h.at : h.does === "move" ? h.to : item.at, 0)), legs = Math.max(1, stops.length - 1);
    return { duration: 220 + 240 * legs, css: (t: number) => { const n = Math.min(legs - 1, Math.floor(t * legs)), e = 1 - (1 - Math.min(1, t * legs - n)) ** 3, a = stops[n], b = stops[n + 1] ?? a; return `opacity: ${item.gone ? Math.min(1, (1 - t) * 5) : Math.min(1, t * 5)}; translate: ${a[0] + (b[0] - a[0]) * e}px ${a[1] + (b[1] - a[1]) * e}px`; } };
  }

  const leaves = (x: Item) => scenes[at].does.some(h => h.does === "drop" && h.item === x.id); // in this step. It is written down when the item gets there

  const list = (all: string[]) => all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`;
  const spoken = $derived(chart.places.map(p => {
    const has = here(now, p.id).map(x => x.value), asks = now.asks.filter(a => a.by === p.id).map(a => nameOf(a.of)), out = gone(now, p.id).map(x => x.value);
    return `${p.name}${has.length ? ` has ${list(has)}` : " is empty"}${asks.length ? `, waits for something from ${list(asks)}` : ""}${out.length ? `, has let go of ${list(out)}` : ""}${now.says[p.id] ? `, shows ${now.says[p.id]}` : ""}${now.closed.includes(p.id) ? ", nothing more comes from it" : ""}`;
  }).join(". "));
  const does = $derived(new Set(scenes.flatMap(s => s.does.map(h => h.does))));
</script>

{#snippet arrow()}<path class="arrow" d="M-6 4 0 -4 6 4" />{/snippet}

<div class="flow" bind:clientWidth={width}>
  <div class="board" role="img" aria-label="{spoken}." style:height="{cards.height}px">
    <svg aria-hidden="true" width="100%" height={cards.height}>
      {#each pipes as p (p.from + p.to)}
        {const shut = $derived(now.closed.includes(p.from))}
        {const asked = $derived(now.asks.some(a => a.of === p.from && a.by === p.to))}
        <g class={{ shut }} data-pipe="{p.from}>{p.to}{asked ? " asked" : ""}{shut ? " closed" : ""}">
          <Cord d={p.down} core={shut ? "#6d7679" : p.color} width={6} />
          <circle class="plug" cx={p.x1} cy={p.y1 + 2} r="5.5" /><circle class="plug" cx={p.x2} cy={p.y2 - 2} r="5.5" />
          {#if asked}<g class="asked" transform="translate({p.middle[0]} {p.middle[1]})"><circle r="10" />{@render arrow()}</g>{/if}
          {#each scenes[at].does as h}{#if h.does === "ask" && h.of === p.from && (h.by ?? outOf(h.of)[0]) === p.to}{#key at}<path class="run" d={p.up} pathLength="100" style:animation-delay="{order.get(h)}s" />{/key}{/if}{/each}
          {#if shut}<path class="end" d="M{p.x1 - 9} {p.y1 + 14}h18" />{/if}
        </g>
      {/each}
    </svg>
    {#each [...cards.all.values()] as c (c.place.id)}
      {const has = $derived(here(now, c.place.id))}
      <div class={["place", { beside, has: has.length, shut: now.closed.includes(c.place.id) }]} data-place={c.place.id} style:translate="{c.x}px {c.y}px" style:width="{cardWide}px" style:height="{c.height}px">
        <div class="name" style:width={beside ? "40%" : undefined} style:height="{beside ? c.height - (c.says.length ? STRIP : 0) - (c.drops ? STRIP : 0) : HEAD + PAD}px"><b>{c.place.name}</b>{#if c.place.note}<small>{c.place.note}</small>{/if}</div>
        {#if c.says.length}<div class="says" style:bottom="{PAD + (c.drops ? STRIP : 0)}px">{now.says[c.place.id] ?? ""}</div>{/if}
        {#if c.drops}{const out = $derived(gone(now, c.place.id))}<div class="away" style:bottom="{PAD - 4}px">{#if out.length}{const first = $derived(out.every(leaves))}<span class={{ late: first }}>lets go:</span>{#each out.slice(-3) as x (x.id)}<s class={{ late: leaves(x) }}>{x.value}</s>{/each}{#if out.length > 3}<span>+{out.length - 3}</span>{/if}{/if}</div>{/if}
      </div>
      {#if c.place.role === "queue"}{#each { length: c.place.room ?? 0 } as _, n}{const spot = $derived(slot(c.place.id, n))}<i class="slot" style:translate="{spot[0]}px {spot[1]}px" style:width="{chip}px"></i>{/each}{/if}
      {#each now.closed.includes(c.place.id) ? outOf(c.place.id).slice(0, 1) : [] as to}{const p = $derived(pipes.find(p => p.from === c.place.id && p.to === to)!)}{const left = $derived(p.x2 > p.x1 + 4)}<span class="shutter" data-words style:left={left ? "auto" : `${p.x1 + 16}px`} style:right={left ? `${width - p.x1 + 16}px` : undefined} style:top="{p.y1 + 5}px">nothing more</span>{/each}
    {/each}
    {#each pipes.filter(p => now.asks.some(a => a.of === p.from && a.by === p.to)) as p (p.from + p.to)}<span class="shutter next" style:left="{p.middle[0] + 17}px" style:top="{p.middle[1] - 10}px" data-words>next?</span>{/each}
    {#each spots as s (s.x.id)}
      <span class={["chip", { gone: s.hidden }]} data-item="{s.x.id} {s.x.at}" style:width="{chip}px" style:translate="{s.left}px {s.top}px" style:transition-delay="{s.delay}s" in:arrive={{ x: s.x, left: s.left, top: s.top }}>{#if s.x.was}<s>{s.x.was}</s>{/if}{s.x.value}</span>
    {/each}
  </div>
  <ul class="key">
    <li><span class="chip still">{now.items.find(x => !x.gone)?.value ?? scenes.flatMap(s => s.does.flatMap(h => h.does === "make" ? h.value : []))[0] ?? ""}</span>is here now</li>
    {#if does.has("ask")}<li><svg viewBox="-11 -11 22 22" class="asked" aria-hidden="true"><circle r="10" />{@render arrow()}</svg>asked for the next one</li>{/if}
    {#if does.has("drop")}<li class="sample"><s>{scenes.flatMap(s => s.does.flatMap(h => h.does === "make" ? h.value : []))[0]}</s>goes no further</li>{/if}
    {#if does.has("close")}<li><svg viewBox="-11 -11 22 22" aria-hidden="true"><path class="end" d="M-8 0h16" /></svg>nothing more comes</li>{/if}
  </ul>
</div>

<style>
  .board { position: relative; background: var(--code); border-radius: 8px; box-shadow: inset 0 3px 7px #000a, 0 1px var(--shine), inset 0 0 0 1px var(--hair); overflow: hidden; color: var(--cink) } .board > * { position: absolute; left: 0; top: 0 }
  .place { box-sizing: border-box; background: linear-gradient(light-dark(#363c40, var(--dark-key)), light-dark(#2a2f32, var(--dark-key2))); border-radius: 7px; box-shadow: inset 0 1px #ffffff26, 0 2px 4px #0009, 0 0 0 1px light-dark(#0008, #ffffff1a); transition: box-shadow .3s .2s } .place.has { box-shadow: inset 0 1px #ffffff26, 0 2px 4px #0009, 0 0 0 2px var(--own) }
  .name { position: absolute; left: 12px; right: 12px; top: 0; display: flex; flex-direction: column; justify-content: center; line-height: 1.25 } .name b { font: 640 14px/1.25 var(--fm); font-stretch: 82%; overflow-wrap: anywhere } .name small { font-size: 12.5px; color: #b9c2c5 } .place.shut .name b { color: #b9c2c5 }
  .says, .away { position: absolute; left: 12px; right: 12px; height: 20px; font: 560 12.5px/20px var(--fm); font-stretch: 80%; white-space: nowrap; overflow: hidden } .says { background: #14181a; border-radius: 4px; padding: 0 8px; color: #dff2b0 } .away { display: flex; gap: 7px; color: #b9c2c5 } .away span { font-family: var(--f) } .late { animation: show .2s .6s both }
  s { text-decoration-thickness: 2px; text-decoration-color: var(--errc) }
  .slot { height: 28px; border: 1.5px dashed #7d8689; border-radius: 5px; box-sizing: border-box }
  .chip { height: 28px; box-sizing: border-box; border-radius: 5px; background: var(--own); color: #14181a; font: 680 13.5px/28px var(--fm); font-stretch: 84%; text-align: center; white-space: nowrap; overflow: hidden; box-shadow: inset 0 1px #fff6, inset 0 -2px #0003, 0 2px 4px #0008; transition: translate .42s var(--out), opacity .2s } .chip s { font-weight: 500; opacity: .75; margin-right: 5px; text-decoration-color: currentcolor; text-decoration-thickness: 1.5px } .chip.gone { opacity: 0 }
  .plug { fill: #9fb0b4; stroke: #14181a; stroke-width: 1.8 } .shutter { font: 560 12px/20px var(--f); color: #c3cbcd } .next { color: var(--glow); animation: show .2s .5s both } .end { stroke: var(--cink); stroke-width: 3.4; stroke-linecap: round }
  .asked circle { fill: #14181a; stroke: var(--glow); stroke-width: 1.6 } .arrow { fill: none; stroke: var(--glow); stroke-width: 2.8; stroke-linecap: round; stroke-linejoin: round } g.asked { animation: show .2s .5s both } @keyframes show { from { opacity: 0 } }
  .run { fill: none; stroke: var(--glow); stroke-width: 5; stroke-linecap: round; stroke-dasharray: 26 200; stroke-dashoffset: 27; animation: run .36s cubic-bezier(.45, 0, .6, 1) both } @keyframes run { from { stroke-dashoffset: 27; opacity: 1 } 90% { opacity: 1 } to { stroke-dashoffset: -101; opacity: 0 } }
  .key { display: flex; flex-wrap: wrap; gap: 6px 18px; margin-top: 12px; font-size: 13px; color: var(--mut) } .key li { display: flex; gap: 7px; align-items: center } .key svg { width: 22px; height: 22px; border-radius: 4px; background: var(--code) } .chip.still { height: 22px; line-height: 22px; min-width: 30px; padding: 0 8px; font-size: 12.5px } .sample s { font: 560 12.5px/1 var(--fm); background: var(--code); color: #b9c2c5; padding: 5px 7px; border-radius: 4px }
</style>
