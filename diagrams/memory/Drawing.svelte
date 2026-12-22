<script lang="ts">
  import { onMount, tick } from "svelte";
  import { links, match, path, type Cable, type Point } from "./cables.ts";
  import type { Scene } from "./diagram.ts";
  let { scenes, at }: { scenes: Scene[]; at: number } = $props();

  type Slot = Scene["stack"][number]["slots"][number];
  type Block = Scene["heap"][number];
  // Everything that ever appears gets its place from the start, so nothing jumps while stepping.
  const plan = $derived.by(() => {
    const frames = new Map<string, { title: string; slots: Map<string, Slot> }>(), heap = new Map<string, Block>(), fixed = new Map<string, Block>();
    const ported = new Set<string>(), toSlot = new Set<string>();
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
      for (const l of links(s)) { ported.add(l.from); if (l.toSlot) toSlot.add(l.from); }
    }
    return { frames, heap, fixed, ported, toSlot };
  });
  const now = $derived.by(() => {
    const s = scenes[at], count = new Map<string, number>(), frames = new Set<string>(), slots = new Map<string, Slot>();
    for (const f of s.stack) {
      const name = `${f.thread ?? ""}/${f.frame}`, n = (count.get(name) ?? 0) + 1;
      count.set(name, n); frames.add(`${name}/${n}`);
      for (const v of f.slots) slots.set(v.id, v);
    }
    return { frames, slots, blocks: new Map([...s.heap, ...s.static].map(b => [b.id, b])), links: links(s) };
  });
  const kindOf = (id: string) => now.links.find(l => l.from === id)?.kind;
  const tag = (v: Slot) => v.state === "moved" ? "moved" : v.state === "dropped" ? "ended" : { owns: "owner", shared: "borrows", exclusive: "borrows to change", weak: "watches", raw: "raw pointer", none: "" }[kindOf(v.id) ?? "none"];

  let stage: HTMLDivElement;
  let cables = $state.raw<Cable[]>([]);
  let frame = 0;
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const ease = (q: number) => q < .5 ? 4 * q ** 3 : 1 - (2 - 2 * q) ** 3 / 2;
  const mix = (a: Point, b: Point, e: number): Point => [a[0] + (b[0] - a[0]) * e, a[1] + (b[1] - a[1]) * e];

  function measure() {
    const o = stage.getBoundingClientRect(), box = (q: string) => { const r = stage.querySelector(q)!.getBoundingClientRect(); return { x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height }; };
    return now.links.map(l => {
      const p = box(`[data-port="${l.from}"]`), t = box(l.toSlot ? `[data-slot="${l.to}"]` : `[data-cells="${l.to}"]`);
      return { ...l, a: [p.x + p.w / 2, p.y + p.h / 2] as Point, b: [t.x - 9, t.y + (l.toSlot ? t.h / 2 : Math.min(t.h / 2, 20))] as Point };
    });
  }
  function place(animate: boolean) {
    cancelAnimationFrame(frame);
    const wanted = match(cables, measure());
    if (!animate || still.matches) { cables = wanted; return; }
    const started = performance.now(), run = (time: number) => {
      const q = Math.min(1, Math.max(0, (time - started) / 650)), e = ease(q);
      cables = wanted.map(c => ({ ...c, a: mix(c.was.a, c.a, e), b: mix(c.was.b, c.b, e) }));
      if (q < 1) frame = requestAnimationFrame(run);
    };
    run(started);
  }
  let ready = false;
  $effect(() => { void at; void scenes; tick().then(() => { if (stage) place(ready); ready = true; }); });
  onMount(() => {
    let width = 0;
    const o = new ResizeObserver(([e]) => { if (e.contentRect.width !== width) { width = e.contentRect.width; place(false); } });
    o.observe(stage);
    document.fonts.ready.then(() => place(false));
    return () => { o.disconnect(); cancelAnimationFrame(frame); };
  });

  // the same picture in words, for screen readers
  const words = $derived([
    ...[...now.slots.values()].map(v => `${v.name}: ${[v.value, tag(v)].filter(Boolean).join(", ")}`),
    ...[...now.blocks.values()].map(b => `${b.id} on the heap: ${b.state === "freed" ? "freed" : b.value ?? b.cells.map(c => c.value).join(", ")}`),
    ...now.links.map(l => `${l.from} ${l.kind === "owns" ? "owns" : "points to"} ${l.to}`),
  ].join(". "));
  const colours = { owns: ["#8f2c08", "var(--own)", 8], shared: ["#12386f", "var(--bor)", 5], exclusive: ["#12386f", "#6fa3ee", 7], weak: ["#8f2c08", "#f0b08f", 4], raw: ["#3b403d", "#9aa39c", 4] } as const;
</script>

{#snippet blocks(all: Map<string, Block>)}
  {#each all as [id, first] (id)}
    {const b = $derived(now.blocks.get(id))}
    {const shown = $derived(b ?? first)}
    <div class="block {b ? b.state : 'none'}" data-block={id}>
      <small>{b?.state === "freed" ? "freed" : shown.label ?? ""}{#each Object.entries(b?.counts ?? {}) as [n, c]}<b class="count">{n} {c}</b>{/each}</small>
      <div class="cells" data-cells={id}>
        {#if shown.value !== undefined}{#each shown.value as ch}<i>{ch === " " ? "␣" : ch}</i>{/each}
        {:else}{#each shown.cells as c}<i class="wide">{#if c.name}<em>{c.name}</em>{/if}{c.value ?? ""}{#if plan.ported.has(c.id)}<s class="port" data-port={c.id}></s>{/if}</i>{/each}{/if}
      </div>
    </div>
  {/each}
{/snippet}

<div class="stage" bind:this={stage} role="img" aria-label={words}>
  <div>
    <div class="caption">Stack</div>
    {#each plan.frames as [key, f] (key)}
      <div class={["frame", { none: !now.frames.has(key) }]} data-frame={f.title}>
        {#if plan.frames.size > 1}<div class="title">{f.title}</div>{/if}
        {#each f.slots as [id, first] (id)}
          {const v = $derived(now.slots.get(id))}
          {const shown = $derived(v ?? first)}
          <div class="slot {v ? v.state : 'none'} {v ? kindOf(id) ?? '' : ''}" data-slot={id}>
            <div class="top"><b>{shown.name}</b>{#if shown.type}<span>{shown.type}</span>{/if}<em>{v ? tag(v) : ""}</em></div>
            <div class="value">
              {#if plan.toSlot.has(id)}<s class="port" data-port={id}></s>{/if}
              <span>{shown.value ?? ""}</span>
              {#if plan.ported.has(id) && !plan.toSlot.has(id)}<span class="ptr">ptr<s class="port" data-port={id}></s></span>{/if}
            </div>
          </div>
        {/each}
      </div>
    {/each}
  </div>
  <div>
    {#if plan.heap.size}<div class="caption">Heap</div>{@render blocks(plan.heap)}{/if}
    {#if plan.fixed.size}<div class="caption">Program data</div>{@render blocks(plan.fixed)}{/if}
  </div>
  <svg aria-hidden="true">
    {#each cables as c (c.key)}
      {const [edge, core, width] = $derived(colours[c.kind])}
      <g data-cable="{c.from}>{c.to}" data-kind={c.kind}>
        <path d={path(c)} stroke={edge} stroke-width={width + 3} /><path d={path(c)} stroke={core} stroke-width={width} stroke-dasharray={c.kind === "weak" || c.kind === "raw" ? "2 9" : undefined} />
        <circle cx={c.a[0]} cy={c.a[1]} r={c.kind === "owns" ? 7 : 5} fill={core} stroke="#191c1a" stroke-width="1.5" />
        <rect data-plug x={c.b[0] - 9} y={c.b[1] - 8} width="15" height="16" rx="3" fill="#191c1a" /><rect x={c.b[0] + 4} y={c.b[1] - 4} width="7" height="8" fill="#a9afa7" />
      </g>
    {/each}
  </svg>
</div>

<style>
  .stage { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, .86fr); gap: 0 clamp(34px, 11%, 72px); padding: 16px 14px 18px 40px; background: #d3d7cf; border-radius: 7px; box-shadow: inset 0 2px 4px #7f857f88, 0 1px #fff }
  .caption { font-weight: 600; font-size: 15px; margin-bottom: 8px }
  .frame { transition: opacity .35s } .frame + .frame { margin-top: 14px } .frame.none { opacity: 0 }
  .title { font: 13px/1.3 var(--fm); color: var(--mut); margin-bottom: 5px }
  .slot { background: #f1f2ec; border: 1px solid #a4aaa2; border-radius: 5px; box-shadow: 0 2px 0 #979d95; margin-bottom: 10px; padding: 6px 10px 7px; min-height: 64px; transition: opacity .35s, background .35s, border-color .35s }
  .top { display: flex; gap: 4px 8px; align-items: baseline; flex-wrap: wrap }
  .top b { font: 600 17px/1.3 var(--fm) } .top span { font-size: 13px; color: var(--mut); white-space: nowrap }
  .top em { margin-left: auto; font: 500 13px/1 var(--fm); display: flex; align-items: center; gap: 6px; white-space: nowrap }
  .top em:not(:empty)::before { content: ""; width: 9px; height: 9px; border-radius: 50%; background: #8b918a; box-shadow: inset 0 1px 2px #0006 }
  .owns .top em::before { background: var(--own) } .shared .top em::before, .exclusive .top em::before { background: var(--bor) }
  .value { display: flex; gap: 10px; align-items: center; font: 14px/1.5 var(--fm); min-height: 21px } .value .ptr { margin-left: auto; white-space: nowrap }
  .port { display: inline-block; width: 17px; height: 17px; border: 4px solid #8b918a; border-radius: 50%; background: #191c1a; margin-left: 5px; vertical-align: -4px } .value > .port { margin-left: 0 }
  .moved { background: #d9dcd5; box-shadow: none } .moved > * { opacity: .72 }
  .dropped { background: none; box-shadow: none; border-style: dashed } .dropped > * { opacity: .55 }
  .slot.none { background: none; box-shadow: none; border-style: dashed; opacity: .4 } .slot.none > * { visibility: hidden }
  .block { margin-bottom: 26px; transition: opacity .4s } .block small { display: flex; gap: 8px; align-items: center; font-size: 13px; min-height: 20px; color: var(--mut); margin-bottom: 4px }
  .count { font: 500 13px/1 var(--fm); background: var(--lcd); color: #1a2114; padding: 4px 6px; border-radius: 3px }
  .cells { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; max-width: 200px }
  .cells i { font: 500 17px/1 var(--fm); min-height: 40px; display: grid; place-items: center; border-radius: 4px; background: #1e2321; color: #d9efb0; box-shadow: inset 0 2px 3px #000; transition: background .4s, color .4s }
  .cells .wide { grid-column: 1 / -1; display: flex; justify-content: space-between; padding: 0 12px; font-size: 15px } .cells em { font-style: normal; color: var(--com) }
  .block.none { opacity: 0 } .freed i { background: #b9beb6; box-shadow: none; color: transparent }
  svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; overflow: visible } path { fill: none; stroke-linecap: round }
  @media (max-width: 640px) { .stage { padding: 12px 8px 12px 30px; gap: 0 30px } .slot { padding-inline: 7px } .value { font-size: 13px; gap: 5px } .top span { display: none } .cells i { font-size: 15px; min-height: 34px } }
</style>
