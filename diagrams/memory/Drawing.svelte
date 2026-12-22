<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import Cord from "../../engine/app/parts/Cord.svelte";
  import { path, Ropes, type Point } from "../../engine/app/ropes.svelte.ts";
  import { links, match, type Cable, type Link } from "./cables.ts";
  import type { Scene } from "./diagram.ts";
  let { scenes, at }: { scenes: Scene[]; at: number } = $props();

  type Slot = Scene["stack"][number]["slots"][number];
  type Block = Scene["heap"][number];
  // Everything that ever appears gets its place from the start, so nothing jumps while stepping.
  const plan = $derived.by(() => {
    const frames = new Map<string, { title: string; slots: Map<string, Slot> }>(), heap = new Map<string, Block>(), fixed = new Map<string, Block>();
    const ported = new Set<string>(), toSlot = new Set<string>(), long = new Set<string>(), kinds = new Set<Link["kind"]>();
    for (const s of scenes) {
      const count = new Map<string, number>();
      for (const f of s.stack) {
        const name = `${f.thread ?? ""}/${f.frame}`, n = (count.get(name) ?? 0) + 1, key = `${name}/${n}`;
        count.set(name, n);
        if (!frames.has(key)) frames.set(key, { title: f.thread ? `${f.frame} (${f.thread})` : f.frame, slots: new Map() });
        for (const v of f.slots) if (!frames.get(key)!.slots.has(v.id)) frames.get(key)!.slots.set(v.id, v);
      }
      for (const b of s.heap) if (!heap.has(b.id) || (b.value?.length ?? 0) > (heap.get(b.id)!.value?.length ?? 0)) heap.set(b.id, b);
      for (const b of s.static) if (!fixed.has(b.id)) fixed.set(b.id, b);
      for (const l of links(s)) { ported.add(l.from); kinds.add(l.kind); if (l.toSlot) toSlot.add(l.from); if (l.kind === "exclusive" || l.kind === "raw") long.add(l.from); }
    }
    return { frames, heap, fixed, ported, toSlot, long, kinds };
  });
  function look(s: Scene) {
    const count = new Map<string, number>(), frames = new Set<string>(), slots = new Map<string, Slot>();
    for (const f of s.stack) {
      const name = `${f.thread ?? ""}/${f.frame}`, n = (count.get(name) ?? 0) + 1;
      count.set(name, n); frames.add(`${name}/${n}`);
      for (const v of f.slots) slots.set(v.id, v);
    }
    return { frames, slots, blocks: new Map([...s.heap, ...s.static].map(b => [b.id, b])), links: links(s) };
  }
  const now = $derived(look(scenes[at]));
  const kindOf = (id: string) => now.links.find(l => l.from === id)?.kind;
  const said = { owns: "owner", shared: "borrows", exclusive: "borrows to change", weak: "watches", raw: "raw pointer", none: "" };
  const tag = (v: Slot) => v.state === "moved" ? "moved" : v.state === "dropped" ? "ended" : said[kindOf(v.id) ?? "none"];

  // What this step changed. It is lit up for a moment, because the change is what the step is about.
  let fresh = $state.raw(new Set<string>()), seen: ReturnType<typeof look> | undefined;
  $effect(() => {
    const next = now, was = seen;
    seen = next;
    if (!was) return;
    const all = (l: typeof next) => new Map<string, unknown>([...l.slots, ...l.blocks]), a = all(was), b = all(next);
    fresh = new Set([...b].filter(([id, v]) => JSON.stringify(v) !== JSON.stringify(a.get(id))).map(([id]) => id));
    const timer = setTimeout(() => { fresh = new Set(); }, 1100);
    return () => clearTimeout(timer);
  });

  let stage: HTMLDivElement;
  const ropes = new Ropes<Cable>();
  let sent = $state.raw(new Map<string, number>()); // cables that were just plugged in send a pulse to their target
  // where something is at rest, even while it is still sliding into place
  function box(q: string) {
    const e = stage.querySelector<HTMLElement>(q)!;
    let x = 0, y = 0;
    for (let p: HTMLElement | null = e; p && p !== stage; p = p.offsetParent as HTMLElement | null) { x += p.offsetLeft; y += p.offsetTop; }
    return { x, y, w: e.offsetWidth, h: e.offsetHeight };
  }
  function measure() {
    return now.links.map(l => {
      // cables that share a target land next to each other
      const p = box(`[data-port="${l.from}"]`), t = box(l.toSlot ? `[data-slot="${l.to}"]` : `[data-cells="${l.to}"]`), same = now.links.filter(x => x.to === l.to);
      const spread = (same.indexOf(l) - (same.length - 1) / 2) * Math.min(17, (t.h - 14) / same.length);
      return { ...l, side: l.toSlot, a: [p.x + p.w / 2, p.y + p.h / 2] as Point, b: [t.x - 9, t.y + (l.toSlot ? t.h / 2 : Math.min(t.h / 2, 20 + (same.length - 1) * 6)) + spread] as Point };
    });
  }
  function place(glide: boolean) {
    const before = ropes.all.filter(r => !r.leaving), wanted = match(before, measure());
    if (glide) sent = new Map(wanted.map(w => { const old = before.find(b => b.key === w.key), same = old && old.from === w.from && old.to === w.to; return [w.key, (sent.get(w.key) ?? 0) + (same ? 0 : 1)]; }));
    ropes.set(wanted, glide);
  }
  let ready = false;
  $effect(() => { void at; void scenes; tick().then(() => { if (stage) untrack(() => place(ready)); ready = true; }); });
  onMount(() => {
    let width = 0;
    const o = new ResizeObserver(([e]) => { if (e.contentRect.width !== width) { width = e.contentRect.width; place(false); } });
    o.observe(stage);
    document.fonts.ready.then(() => place(false));
    return () => { o.disconnect(); ropes.stop(); };
  });

  // pointing at a variable or a block shows only the cables that belong to it
  let over = $state<string>();
  const owner = (id: string) => [...now.blocks.values()].find(b => b.cells.some(c => c.id === id))?.id ?? id;
  const dim = (l: Link) => over !== undefined && over !== owner(l.from) && over !== l.to && now.links.some(x => owner(x.from) === over || x.to === over);
  const reach = (id: string, i: number) => now.links.find(l => l.to === id && l.range && i >= l.range[0] && i < l.range[1])?.kind;

  // the same picture in words, for screen readers
  const words = $derived([
    ...[...now.slots.values()].map(v => `${v.name}: ${[v.value, tag(v)].filter(Boolean).join(", ")}`),
    ...[...now.blocks.values()].map(b => `${b.id} on the heap: ${b.state === "freed" ? "freed" : b.value ?? b.cells.map(c => c.value).join(", ")}`),
    ...now.links.map(l => `${l.from} ${l.kind === "owns" ? "owns" : "points to"} ${l.to}`),
  ].join(". ") || "Nothing is in memory yet.");
  const cable = { owns: ["var(--own)", 8], shared: ["#4b8df5", 5], exclusive: ["#4b8df5", 8.5], weak: ["#ffab85", 4], raw: ["#a7b1b4", 4] } as const;
</script>

{#snippet blocks(all: Map<string, Block>)}
  {#each all as [id, first] (id)}
    {const b = $derived(now.blocks.get(id))}
    {const shown = $derived(b ?? first)}
    <div class="block {b ? b.state : 'none'}" data-block={id} data-fresh={fresh.has(id)} onpointerenter={() => { over = id; }} onpointerleave={() => { over = undefined; }} role="presentation">
      <small>{b?.state === "freed" ? "freed" : shown.label ?? ""}{#each Object.entries(b?.counts ?? {}) as [n, c]}{#key c}<b class="count">{n} {c}</b>{/key}{/each}</small>
      <div class="cells" data-cells={id}>
        {#if shown.value !== undefined}{#each shown.value as ch, i}<i class={reach(id, i)} style:--i={i}><u>{ch === " " ? "␣" : ch}</u></i>{/each}
        {:else}{#each shown.cells as c, i}<i class={["wide", reach(id, i)]} style:--i={i}>{#if c.name}<em>{c.name}</em>{/if}<u>{c.value ?? ""}</u>{#if plan.ported.has(c.id)}<s class="port" data-port={c.id}></s>{/if}</i>{/each}{/if}
      </div>
    </div>
  {/each}
{/snippet}

<div class="stage well" bind:this={stage} role="img" aria-label={words}>
  <div class="stack">
    <div class="caption">Stack</div>
    {#each plan.frames as [key, f] (key)}
      <div class={["frame", { none: !now.frames.has(key) }]} data-frame={f.title}>
        {#if plan.frames.size > 1}<div class="title">{f.title}</div>{/if}
        {#each f.slots as [id, first] (id)}
          {const v = $derived(now.slots.get(id))}
          {const shown = $derived(v ?? first)}
          <div class="slot {v ? v.state : 'none'} {v ? kindOf(id) ?? '' : ''}" data-slot={id} data-fresh={fresh.has(id)} onpointerenter={() => { over = id; }} onpointerleave={() => { over = undefined; }} role="presentation">
            <div class={["plate", { long: plan.long.has(id) }]}>
              <div class={["top", { wired: plan.ported.has(id) && !plan.toSlot.has(id) }]}><b>{shown.name}</b>{#if shown.type}<span>{shown.type}</span>{/if}<em>{v ? tag(v) : ""}</em></div>
              <div class="value">
                {#if plan.toSlot.has(id)}<s class="port" data-port={id}></s>{/if}
                {#key shown.value}<span class="reading">{shown.value ?? ""}</span>{/key}
                {#if plan.ported.has(id) && !plan.toSlot.has(id)}<span class="ptr">ptr<s class="port" data-port={id}></s></span>{/if}
              </div>
            </div>
          </div>
        {/each}
      </div>
    {/each}
  </div>
  <div class="heap">
    {#if plan.heap.size}<div class="caption">Heap</div>{@render blocks(plan.heap)}{/if}
    {#if plan.fixed.size}<div class="caption">Program data</div>{@render blocks(plan.fixed)}{/if}
  </div>
  <svg aria-hidden="true">
    {#each ropes.all as c (`${c.key}${c.leaving ? "-out" : ""}`)}
      {const [core, width] = $derived(cable[c.kind])}
      {const { a, b } = $derived(c)}
      <g data-cable={c.leaving ? undefined : `${c.from}>${c.to}`} data-kind={c.kind} class={{ dim: !c.leaving && dim(c) }} style:opacity={c.leaving ? c.fade : undefined}>
        <Cord d={path(c)} {core} {width} dash={c.kind === "weak" || c.kind === "raw" ? "1 9" : undefined} pulse={c.leaving ? 0 : sent.get(c.key)} />
        {#if c.kind === "exclusive"}<path class="stripe" d={path(c)} />{/if}
        <circle cx={a[0]} cy={a[1]} r={c.kind === "owns" ? 7.5 : 6.5} fill={core} stroke="#14181a" stroke-width="1.6" /><circle cx={a[0] - 1} cy={a[1] - 2} r="2.2" fill="#fff" opacity=".6" />
        <rect x={b[0] + 5} y={b[1] - 3.5} width="8" height="7" rx="1" fill="#c9d1d3" stroke="#14181a" stroke-width="1" /><rect data-plug x={b[0] - 9} y={b[1] - 8} width="15" height="16" rx="4" fill={core} stroke="#14181a" stroke-width="1.6" /><path class="grip" d="M{b[0] - 4} {b[1] - 4}v8M{b[0]} {b[1] - 4}v8" />
      </g>
    {/each}
  </svg>
  {#if plan.kinds.size}
    <ul class="key">{#each plan.kinds as k}<li><svg viewBox="0 0 30 12"><path d="M3 4Q15 13 27 4" stroke="#14181a" stroke-width={cable[k][1] * .7 + 2} /><path d="M3 4Q15 13 27 4" stroke={cable[k][0]} stroke-width={cable[k][1] * .7} stroke-dasharray={k === "weak" || k === "raw" ? "1 6" : undefined} /></svg>{k === "owns" ? "owns" : said[k]}</li>{/each}</ul>
  {/if}
</div>

<style>
  .stage { position: relative; display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, .88fr); gap: 0 clamp(30px, 9%, 64px); padding: 14px 16px 12px 44px }
  .caption { font: 600 14px/1.3 var(--f); font-stretch: 112%; margin-bottom: 9px } .heap .block + .caption { margin-top: 6px }
  .heap { margin: -14px -16px -12px -20px; padding: 14px 16px 12px 20px; border-radius: 0 9px 9px 0; background: radial-gradient(circle, light-dark(#0b10132b, #00000080) 0 1.4px, #0000 1.9px) 8px 8px / 16px 16px }
  .frame { transition: opacity .3s, translate .4s var(--out) } .frame + .frame { margin-top: 14px } .frame.none { opacity: 0; translate: -18px 0 }
  .title { font: 500 13px/1.3 var(--fm); font-stretch: 85%; color: var(--mut); margin-bottom: 5px }

  /* a variable is a plate that slides into its bay */
  .slot { position: relative; min-height: 66px; margin-bottom: 9px; border-radius: 7px; background: light-dark(#0b101312, #0000003d); box-shadow: inset 0 1px 3px light-dark(#0b101333, #000a) }
  .plate { height: 100%; min-height: 66px; padding: 7px 11px 8px; border-radius: 7px; background: linear-gradient(var(--key), var(--key2)); box-shadow: inset 0 1px var(--shine), 0 0 0 1px light-dark(#0b10132e, #0008), 0 3px 0 light-dark(#a9b2b5, #0c0e0f), 0 6px 12px #0b10131f; transition: translate .4s var(--out), opacity .25s, background .3s, box-shadow .3s }
  .top { display: flex; gap: 4px 9px; align-items: baseline } .wired { padding-right: 28px } .long { min-height: 90px } .long .top { flex-wrap: wrap } /* room for a long word such as "borrows to change" */
  .top b { font: 640 16px/1.45 var(--fm); font-stretch: 88% } .top span { font: 13px/1.4 var(--f); color: var(--mut); white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
  .top em { margin-left: auto; font: 560 13px/1 var(--f); display: flex; align-items: center; gap: 7px; white-space: nowrap }
  .top em:not(:empty)::before { content: ""; width: 10px; height: 10px; border-radius: 50%; background: light-dark(#0b101340, #ffffff33); box-shadow: inset 0 1px 2px #0006; transition: background .2s .4s, box-shadow .2s .4s }
  .owns .top em::before { background: var(--own); box-shadow: inset 0 1px #fff9, 0 0 9px #ff5f1f99 } .shared .top em::before, .exclusive .top em::before { background: #4b8df5; box-shadow: inset 0 1px #fff9, 0 0 9px #4b8df599 }
  .value { display: flex; gap: 10px; align-items: center; font: 430 13px/1.5 var(--fm); font-stretch: 80%; min-height: 24px } .value .ptr { margin-left: auto; white-space: nowrap; color: var(--mut) }
  .port { display: inline-block; flex: none; width: 21px; height: 21px; margin-left: 7px; vertical-align: -6px; border-radius: 50%; background: radial-gradient(circle, #050607 0 4.6px, #59646833 5px 5.2px, #98a3a7 5.8px 7.8px, #69757a 8.4px 10px, #0000 10.5px) } .value > .port { margin-left: -2px }
  .moved .plate { background: repeating-linear-gradient(-45deg, #0000 0 7px, light-dark(#0b10130d, #ffffff0a) 7px 8.5px), var(--pn2); box-shadow: inset 0 0 0 1px var(--line) } .moved .top b, .moved .reading { opacity: .62 } .moved .top b { text-decoration: line-through; text-decoration-thickness: 1.5px }
  .dropped .plate { background: none; box-shadow: inset 0 0 0 1.5px var(--line) } .dropped .plate > * { opacity: .6 }
  .slot.none .plate { opacity: 0; translate: -26px 0; visibility: hidden; transition: translate .25s ease-in, opacity .2s, visibility 0s .25s }
  .slot[data-fresh=true]::after { content: ""; position: absolute; inset: -3px; border-radius: 10px; border: 2.5px solid var(--own); opacity: 0; pointer-events: none; animation: notice 1s ease-out } .shared[data-fresh=true]::after, .exclusive[data-fresh=true]::after { border-color: #4b8df5 } .moved[data-fresh=true]::after, .dropped[data-fresh=true]::after { border-color: var(--mut) }
  @keyframes notice { 0% { opacity: 0; inset: 1px } 25% { opacity: 1; inset: -3px } 60% { opacity: .9 } }
  .reading { animation: roll .3s var(--out) } @keyframes roll { from { opacity: 0; translate: 0 7px } }

  /* a heap block is a row of lit cells: they come on one by one, and go dark when the block is freed */
  .block { margin-bottom: 22px; transition: opacity .3s } .block small { display: flex; gap: 8px; align-items: center; font-size: 13px; min-height: 22px; color: var(--mut); margin-bottom: 4px }
  .count { font: 560 13px/1 var(--fm); font-stretch: 85%; background: var(--lcd); color: var(--lcdink); padding: 5px 7px; border-radius: 4px; box-shadow: inset 0 0 0 1px var(--lcdedge); animation: roll .3s .3s var(--out) both }
  .cells { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; max-width: 216px }
  .cells i { position: relative; font: 560 17px/1 var(--fm); min-height: 42px; display: grid; place-items: center; border-radius: 5px; background: linear-gradient(#191e20, #0f1214); color: var(--glow); box-shadow: inset 0 0 0 1px #000, inset 0 2px 4px #000, 0 1px light-dark(#fff, #ffffff14); transition: background .3s calc(var(--i) * 40ms), box-shadow .3s calc(var(--i) * 40ms) }
  .cells u { text-decoration: none; text-shadow: 0 0 10px #dff2b080; transition: opacity .22s calc(.12s + var(--i) * 45ms), scale .3s calc(.12s + var(--i) * 45ms) var(--snap) }
  .cells .wide { grid-column: 1 / -1; display: flex; align-items: center; gap: 10px; padding: 0 12px; font-size: 14px; font-stretch: 82% } .wide u { margin-left: auto } .cells em { font-style: normal; color: var(--com) } .wide .port { margin: 0 -4px 0 0 }
  .cells .shared, .cells .exclusive { box-shadow: inset 0 0 0 2.5px #4b8df5 } .cells .owns { box-shadow: inset 0 0 0 2.5px var(--own) }
  .block.none { opacity: 0 } .none u, .freed u { opacity: 0; scale: .3 }
  .freed i { background: light-dark(#0b10131a, #0000004d); box-shadow: inset 0 1px 3px light-dark(#0b101340, #000a) } .freed em { opacity: 0 } .freed .port { opacity: .3 }

  .stage > svg { position: absolute; z-index: 2; inset: 0; width: 100%; height: 100%; pointer-events: none; overflow: visible } g { transition: opacity .15s } .dim { opacity: .16 }
  .stripe, .grip, .key path { fill: none; stroke-linecap: round } .stripe { stroke: #fff; stroke-width: 2.2; opacity: .8 } .grip { stroke: #0b101399; stroke-width: 1.4 }
  .key { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 4px 20px; margin-top: 6px; font-size: 13px; color: var(--mut) } .key li { display: flex; align-items: center; gap: 8px } .key svg { width: 30px }
  @media (max-width: 640px) { .stage { padding: 12px 10px 12px 34px; gap: 0 26px } .heap { margin: -12px -10px -12px -14px; padding: 12px 10px 12px 14px } .plate { padding-inline: 8px } .value { gap: 5px } .top span { display: none } .cells i { font-size: 15px; min-height: 36px } }
</style>
