<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import Cord from "../../engine/app/parts/Cord.svelte";
  import Socket from "../../engine/app/parts/Socket.svelte";
  import { path, Ropes, still, type End, type Point } from "../../engine/app/ropes.svelte.ts";
  import { links, match, type Cable, type Link } from "./cables.ts";
  import type { Scene } from "./diagram.ts";
  let { scenes, at }: { scenes: Scene[]; at: number } = $props();

  type Slot = Scene["stack"][number]["slots"][number];
  type Block = Scene["heap"][number];
  type Part = { key: string; name?: string; value?: string; port?: string; state?: string; field?: boolean };
  type Doing = { word?: "running" | "waiting for"; for?: string };
  // Everything that ever appears gets its place from the start, so nothing jumps while stepping.
  const plan = $derived.by(() => {
    const frames = new Map<string, { title: string; calls: number; slots: Map<string, Slot>; widest: Doing }>(), heap = new Map<string, Block>(), fixed = new Map<string, Block>();
    const rooms = new Map<string, number>(), ported = new Set<string>(), toSlot = new Set<string>(), widest = new Map<string, string>(), kinds = new Set<Link["kind"]>(), crowded = new Set<string>();
    const wide = new Set<string>(); let left = 0, lanes = 0, back = false; // wide: variables whose value stands below the name. left: how many cables run side by side to the left of the stack, at most. lanes: the same from block to block. back: if any go from a block to a variable
    for (const s of scenes) {
      const count = new Map<string, number>();
      for (const f of s.stack) {
        const name = `${f.thread ?? ""}/${f.frame}`, n = (count.get(name) ?? 0) + 1, key = `${name}/${n}`;
        count.set(name, n);
        if (!frames.has(key)) frames.set(key, { title: f.thread ? `${f.frame} (${f.thread})` : f.frame, calls: 0, slots: new Map(), widest: {} });
        for (const v of f.slots) {
          if (!frames.get(key)!.slots.has(v.id)) frames.get(key)!.slots.set(v.id, v);
          rooms.set(v.id, Math.max(rooms.get(v.id) ?? 0, v.fields?.length ?? 0));
        }
      }
      for (const b of s.heap) if (!heap.has(b.id) || (b.value?.length ?? 0) > (heap.get(b.id)!.value?.length ?? 0)) heap.set(b.id, b);
      for (const b of s.static) if (!fixed.has(b.id)) fixed.set(b.id, b);
      const parts = links(s).filter(l => l.range).map(l => l.to);
      for (const to of parts) if (parts.indexOf(to) !== parts.lastIndexOf(to)) crowded.add(to);
      for (const l of links(s)) { ported.add(l.from); kinds.add(l.kind); if (l.toSlot) toSlot.add(l.from); }
      left = Math.max(left, links(s).filter(l => l.toSlot && !l.inBlock).length);
      // fields with long words need the whole width. A cable between a field and another variable goes straight out to the left, so no name may stand there
      for (const v of s.stack.flatMap(f => f.slots)) if (v.fields?.some(f => `${f.name ?? ""}${f.value ?? ""}`.length > 8 || links(s).some(l => l.toSlot && (l.from === f.id || l.to === f.id)))) wide.add(v.id);
      const shown = look(s);
      for (const [key, now] of shown.frames) { const f = frames.get(key)!, long = (d: Doing) => (d.word?.length ?? 0) + (d.for?.length ?? 0); if (long(now) > long(f.widest)) f.widest = now; }
      for (const v of shown.slots.values()) { const word = tag(v, shown); if (states.indexOf(word) > states.indexOf(widest.get(v.id) ?? "")) widest.set(v.id, word); }
      lanes = Math.max(lanes, links(s).filter(l => l.inBlock && !l.toSlot).length); back ||= links(s).some(l => l.inBlock && l.toSlot);
    }
    // calls of one function in one thread are numbered, when there can be several at a time
    for (const [key, f] of frames) f.calls = [...frames.keys()].filter(k => k.startsWith(key.slice(0, key.lastIndexOf("/") + 1))).length;
    return { frames, heap, fixed, rooms, ported, toSlot, widest, kinds, crowded, wide, left: Math.min(left, 6), lanes: Math.min(lanes, 6), back };
  });
  function look(s: Scene) {
    const count = new Map<string, number>(), frames = new Map<string, Doing>(), slots = new Map<string, Slot>();
    for (const [i, f] of s.stack.entries()) {
      const name = `${f.thread ?? ""}/${f.frame}`, n = (count.get(name) ?? 0) + 1;
      count.set(name, n);
      // The newest call of a thread is the one that runs. When all its variables have ended, it is over or about to be, so nothing is said.
      const next = s.stack.slice(i + 1).find(o => o.thread === f.thread), over = f.slots.length > 0 && f.slots.every(v => v.state === "dropped");
      frames.set(`${name}/${n}`, next ? { word: "waiting for", for: next.frame } : over ? {} : { word: "running" });
      for (const v of f.slots) slots.set(v.id, v);
    }
    return { frames, slots, blocks: new Map([...s.heap, ...s.static].map(b => [b.id, b])), links: links(s) };
  }
  const now = $derived(look(scenes[at]));
  // a variable with fields is known by the strongest pointer in it
  const kindOf = (id: string, at = now) => { const parts = [id, ...(at.slots.get(id)?.fields ?? []).map(f => f.id)], mine = at.links.filter(l => parts.includes(l.from)); return (["owns", "exclusive", "shared", "weak", "raw"] as const).find(k => mine.some(l => l.kind === k)); };
  const said = { owns: "owner", shared: "borrows", exclusive: "borrows mutably", weak: "watches", raw: "raw pointer", none: "" };
  const states = ["", "ended", "owner", "moved", "borrows", "watches", "raw pointer", "borrows mutably"]; // from narrow to wide
  const tag = (v: Slot, at = now) => v.state === "moved" ? "moved" : v.state === "dropped" ? "ended" : said[kindOf(v.id, at) ?? "none"];

  // What a variable holds, in the order of its cells: a pointer, then its numbers, such as "len 3, cap 3", or one plain value.
  function partsOf(v: Slot): Part[] {
    const plain = (text?: string) => text?.replace(/^value /, "");
    if (v.fields) return v.fields.map(f => ({ key: f.id, name: f.name, value: plain(f.value), port: plan.ported.has(f.id) ? f.id : undefined, state: f.state, field: true }));
    const numbers = v.value?.split(", ").map(t => /^([a-z]+) (-?[\d.]+)$/i.exec(t)), named = v.value !== undefined && !v.value.startsWith("value ") && numbers?.every(n => n);
    const pointer: Part[] = plan.ported.has(v.id) ? [{ key: "ptr", name: "ptr", port: v.id }] : [];
    const parts = [...pointer, ...named ? numbers!.map(n => ({ key: n![1], name: n![1], value: n![2] })) : v.value !== undefined && !(pointer.length && v.value === "pointer") ? [{ key: "value", value: plain(v.value) }] : []];
    return parts.length ? parts : [{ key: "value" }];
  }

  // What leaves keeps the look it had while it fades out. Without this, a freed block would light up again before it is gone.
  const last = $derived.by(() => { void plan; return { frames: new Map<string, Doing>(), slots: new Map<string, { v: Slot; kind: string; word: string }>(), blocks: new Map<string, Block>() }; });
  function frameFace(key: string) {
    const does = now.frames.get(key);
    if (does) last.frames.set(key, does);
    return last.frames.get(key) ?? {};
  }
  function slotFace(id: string, first: Slot) {
    const v = now.slots.get(id);
    if (v) last.slots.set(id, { v, kind: kindOf(id) ?? "", word: tag(v) });
    return last.slots.get(id) ?? { v: first, kind: "", word: "" };
  }
  function blockFace(id: string, first: Block) {
    const b = now.blocks.get(id);
    if (b) last.blocks.set(id, b);
    return last.blocks.get(id) ?? first;
  }
  // a new value has the colour of the ring at first
  const change = (_: Element) => ({ duration: still() ? 0 : 500, css: (_: number, left: number) => `translate: 0 ${4 * left ** 3}px; color: color-mix(in srgb, var(--lit) ${100 * left}%, currentColor)` });

  // What this step changed. It is lit up for a moment, because the change is what the step is about.
  let fresh = $state.raw(new Set<string>()), seen: ReturnType<typeof look> | undefined;
  $effect(() => {
    const next = now, was = seen;
    seen = next;
    if (!was) return;
    const all = (l: typeof next) => new Map<string, unknown>([...l.slots, ...l.blocks]), a = all(was), b = all(next);
    fresh = new Set([...b].filter(([id, v]) => JSON.stringify(v) !== JSON.stringify(a.get(id))).map(([id]) => id));
    const timer = setTimeout(() => { fresh = new Set(); }, 650);
    return () => clearTimeout(timer);
  });

  const uid = $props.id();
  let stage: HTMLDivElement;
  const taken = $derived(new Set(now.links.map(l => l.from))); // sockets with a cable in them
  const ropes = new Ropes<Cable>();
  let sent = $state.raw(new Map<string, number>()); // cables that were just plugged in send a pulse to their target
  // where something is at rest, even while it is still sliding into place
  function box(q: string) {
    const e = stage.querySelector<HTMLElement>(q)!;
    let x = 0, y = 0;
    for (let p: HTMLElement | null = e; p && p !== stage; p = p.offsetParent as HTMLElement | null) { x += p.offsetLeft; y += p.offsetTop; }
    return { x, y, w: e.offsetWidth, h: e.offsetHeight };
  }
  // A pointer to part of a block lands beside the row where its part begins, and a frame shows how far it reaches.
  function part(l: Link, left: number, right?: number) {
    const [from, to] = l.range!, cells = Array.from({ length: to - from }, (_, i) => box(`[data-cells="${l.to}"] > :nth-child(${from + i + 1})`));
    const rows: { x: number; y: number; w: number; h: number }[] = [];
    for (const c of cells) {
      const last = rows.at(-1);
      if (last && last.y === c.y) last.w = c.x + c.w - last.x;
      else if (last && last.x === c.x && last.w === c.w && c.w > 100) last.h = c.y + c.h - last.y; // named cells are one below the other
      else rows.push({ ...c });
    }
    // views that overlap are framed one inside the other
    const others = now.links.filter(x => x.to === l.to && x.range && x.range[0] < to && from < x.range[1]), inset = others.indexOf(l) * 4 - 2, first = rows[0];
    const frames = rows.map(r => ({ x: r.x + inset, y: r.y + inset, w: r.w - 2 * inset, h: r.h - 2 * inset }));
    const y = first.y + first.h / 2 + (others.indexOf(l) - (others.length - 1) / 2) * 17;
    // the lead runs under the cells before the part, so that it does not cross them out
    const under = first.y + first.h + 3 + others.indexOf(l) * 3;
    if (right !== undefined) return { frames, leadFrom: first.x + first.w < right - 1 ? (y: number) => `M${right + 3} ${y}V${under}H${first.x + first.w - 8}V${first.y + first.h - inset}` : undefined, row: first.y, b: [right + 9, y] as Point };
    const leadFrom = first.x > left + 1 ? (y: number) => `M${left - 3} ${y}V${under}H${first.x + 8}V${first.y + first.h - inset}` : undefined;
    return { frames, leadFrom, row: first.y, b: [left - 9, y] as Point };
  }
  // where the row ends that holds this cell of a block, which can have fewer cells than there is room for
  function rowEnd(id: string, cell = 0) {
    const cells = [...stage.querySelectorAll<HTMLElement>(`[data-cells="${id}"] > *`)], first = cells[cell];
    return first && Math.max(...cells.filter(c => c.offsetTop === first.offsetTop).map(c => box(`[data-cells="${id}"] > :nth-child(${cells.indexOf(c) + 1})`)).map(b => b.x + b.w));
  }
  // what the learner calls a pointer: a variable, or a field of one
  const called = (id: string): string => {
    for (const s of now.slots.values()) { if (s.id === id) return s.name; const f = s.fields?.find(f => f.id === id); if (f) return `${s.name}.${f.name ?? id}`; }
    for (const b of now.blocks.values()) { // a place in a list is known by its number
      const i = b.cells.findIndex(c => c.id === id), holder = now.links.find(l => l.to === b.id && l.kind === "owns" && !l.inBlock);
      if (i >= 0) return b.cells[i].name ?? (holder ? `${called(holder.from)}[${i}]` : id);
    }
    return id;
  };
  function measure() {
    const stack = box(".stack");
    const all = now.links.map((l): Link & End & Partial<Cable> & { leadFrom?: (y: number) => string } => {
      // cables that share a target land next to each other
      const p = box(`[data-port="${l.from}"]`), t = box(`[data-slot="${l.to}"],[data-field="${l.to}"],[data-cell="${l.to}"],[data-cells="${l.to}"]`), same = now.links.filter(x => x.to === l.to && x.inBlock === l.inBlock), a: Point = [p.x + p.w / 2, p.y + p.h / 2];
      // what a block points to is plugged in from the right, so that the cable stays clear of everything in between
      const right = l.inBlock ? rowEnd(l.to, l.range?.[0]) ?? t.x + t.w : undefined, side = l.toSlot || l.inBlock;
      if (l.range) return { ...l, side: l.inBlock, flip: l.inBlock, a, ...part(l, t.x, right) };
      // between variables the lowest borrower is plugged in highest, because its cable is the outermost
      const spread = (l.toSlot && !l.inBlock ? -1 : 1) * (same.indexOf(l) - (same.length - 1) / 2) * Math.min(17, (t.h - 14) / same.length);
      // the row it is plugged into can have a socket at that end. Then the plug sits above the cable that comes out there
      const busy = stage.querySelector(`[data-cells="${l.to}"] > :first-child > .port${l.inBlock ? ":last-child" : ":first-child"}`) ? 5 : undefined;
      return { ...l, side, flip: l.inBlock, a, b: [right === undefined ? t.x - 9 : right + 9, t.y + (busy ?? (l.toSlot || t.h < 60 ? t.h / 2 : Math.min(t.h / 2, 20 + (same.length - 1) * 6))) + spread] as Point };
    });
    // From variable to variable, cables run down the left side, each in a lane of its own. The shortest one is the innermost.
    const beside: { top: number; end: number; n: number }[] = [], far = (l: End) => Math.abs(l.a[1] - l.b[1]);
    for (const l of all.filter(l => l.toSlot && !l.inBlock).sort((p, q) => far(p) - far(q))) {
      const top = Math.min(l.a[1], l.b[1]) - 8, end = Math.max(l.a[1], l.b[1]) + 8, n = Math.max(-1, ...beside.filter(o => o.top < end && top < o.end).map(o => o.n)) + 1;
      beside.push({ top, end, n });
      l.lane = stack.x - 28 - n * 12;
      l.exit = stack.x;
    }
    // Those to a block leave the plate sideways, clear of the cells below their jack. Plugs that would lie on each other are put one below the other, in the order of the jacks.
    const across = all.filter(l => !l.toSlot && !l.inBlock).sort((p, q) => p.b[1] - q.b[1]), groups: typeof all[] = [];
    for (const l of across) { l.out = stack.x + stack.w - l.a[0] + (plan.back ? 20 : 0); const near = groups.find(g => g[0].to === l.to && l.b[1] - g.at(-1)!.b[1] < 17); if (near) near.push(l); else groups.push([l]); }
    for (const g of groups.filter(g => g.length > 1)) {
      const middle = g.reduce((sum, l) => sum + l.b[1], 0) / g.length, step = Math.min(18, (box(`[data-cells="${g[0].to}"]`).h - 6) / (g.length - 1));
      g.sort((p, q) => p.a[1] - q.a[1]).forEach((l, i) => { l.b = [l.b[0], middle + (i - (g.length - 1) / 2) * step]; });
    }
    for (const l of all) l.lead = l.leadFrom?.(l.b[1]);
    // Cables from block to block run down beside the heap, each in a lane of its own. The one that begins highest is the outermost.
    const down = all.filter(l => l.flip && !l.toSlot).map(l => ({ l, top: Math.min(l.a[1], l.b[1]) - 8, end: Math.max(l.a[1], l.b[1]) + 8, n: 0 })).sort((p, q) => q.top - p.top || p.end - q.end), edge = Math.max(...down.map(({ l }) => Math.max(l.a[0] + 16, l.b[0]))), gap = parseFloat(getComputedStyle(stage).getPropertyValue("--lane"));
    down.forEach((d, i) => { d.n = Math.max(0, ...down.slice(0, i).filter(o => o.top < d.end && d.top < o.end).map(o => o.n + 1)); d.l.lane = edge + gap + 3 + d.n * gap; });
    // Those from a block back to a variable go up through the gap between the two columns.
    const back = all.filter(l => l.flip && l.toSlot);
    if (back.length) {
      const left = Math.max(...back.map(l => l.b[0])) + 13, room = Math.max(0, box(".heap .cells").x - 22 - left), step = Math.min(9, room / Math.max(1, back.length - 1));
      back.forEach((l, i) => { l.lane = left + (room - step * (back.length - 1)) / 2 + i * step; });
    }
    // Views of the same block get name tags, side by side where two of them begin in the same row.
    const tags: { x: number; y: number; w: number }[] = [];
    for (const l of all.filter(l => l.frames && plan.crowded.has(l.to)).sort((p, q) => p.frames![0].x - q.frames![0].x || p.range![1] - q.range![1])) {
      const name = called(l.from), whole = box(`[data-cells="${l.to}"]`), t = { name, x: l.frames![0].x - 1, y: l.row! - 17, w: name.length * 6.6 + 10 };
      t.x = Math.min(t.x, whole.x + whole.w + 3 - t.w);
      for (const o of tags) if (o.y === t.y && t.x < o.x + o.w + 3) t.x = o.x + o.w + 3;
      tags.push(t);
      l.tag = t;
    }
    return all;
  }
  function place(glide: boolean) {
    const before = ropes.all.filter(r => !r.leaving), wanted = match(before, measure());
    if (glide) sent = new Map(wanted.map(w => { const old = before.find(b => b.key === w.key), same = old && old.from === w.from && old.to === w.to; return [w.key, (sent.get(w.key) ?? 0) + (same ? 0 : 1)]; }));
    if (!glide) ropes.all = []; // a new width: the cables are at rest in their new places, instead of swinging there from the old ones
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
  const owner = (id: string) => [...now.blocks.values()].find(b => b.cells.some(c => c.id === id))?.id ?? [...now.slots.values()].find(s => s.fields?.some(f => f.id === id))?.id ?? id;
  const dim = (l: Link) => over !== undefined && over !== owner(l.from) && over !== owner(l.to) && now.links.some(x => owner(x.from) === over || owner(x.to) === over);

  const title = (key: string) => { const f = plan.frames.get(key)!; return f.calls > 1 ? `${f.title} call ${key.slice(key.lastIndexOf("/") + 1)}` : f.title; };
  // the same picture in words, for screen readers
  const words = $derived([
    ...[...now.frames].flatMap(([key, does]) => [`${title(key)}${does.word ? `, ${does.word} ${does.for ?? ""}`.trimEnd() : ""}, has ${[...plan.frames.get(key)!.slots.keys()].flatMap(id => now.slots.get(id)?.name ?? []).join(" and ") || "no variables yet"}`]),
    ...[...now.slots.values()].map(v => `${v.name}${now.frames.size > 1 ? ` in ${title([...plan.frames].find(([key, f]) => now.frames.has(key) && f.slots.has(v.id))![0])}` : ""}: ${[v.value, ...(v.fields ?? []).map(f => `${f.name ?? "field"} ${f.state ?? f.value ?? ""}`.trim()), tag(v)].filter(Boolean).join(", ")}`),
    ...[...now.blocks.values()].map(b => `${b.id} ${plan.fixed.has(b.id) ? "in the program data" : "on the heap"}: ${b.state === "freed" ? "freed" : b.value ?? b.cells.map(c => c.value).join(", ")}`),
    ...now.links.map(l => `${called(l.from)} ${l.kind === "owns" ? "owns" : "points to"} ${l.range ? `cells ${l.range[0] + 1} to ${l.range[1]} of ` : ""}${called(l.to)}`),
  ].join(". ") || "Nothing is in memory yet.");
  const cable = { owns: ["var(--own)", 8], shared: ["#4b8df5", 5], exclusive: ["#4b8df5", 8.5], weak: ["#ffab85", 4], raw: ["#a7b1b4", 4] } as const;
</script>

{#snippet blocks(all: Map<string, Block>)}
  {#each all as [id, first] (id)}
    {const shown = $derived(blockFace(id, first))}
    <div class={["block", shown.state, { none: !now.blocks.has(id) }]} data-block={id} data-fresh={fresh.has(id)} onpointerenter={() => { over = id; }} onpointerleave={() => { over = undefined; }} role="presentation">
      <small>{shown.state === "freed" ? "freed" : shown.label ?? ""}{#each Object.entries(shown.counts ?? {}) as [n, c]}{#key c}<b class="count">{n} {c}</b>{/key}{/each}</small>
      <div class={["cells", { crowded: plan.crowded.has(id) }]} data-cells={id}>
        {#if shown.value !== undefined}{#each shown.value as ch, i}<i style:--i={i}><u>{ch === " " ? "␣" : ch}</u></i>{/each}
        {:else}{#each shown.cells as c, i}<i class="named" data-cell={c.id} style:--i={i}>{#if plan.toSlot.has(c.id)}<s class={["port", { taken: taken.has(c.id) }]} data-port={c.id}></s>{/if}{#if c.name}<em>{c.name}</em>{/if}<u>{c.value ?? ""}</u>{#if plan.ported.has(c.id) && !plan.toSlot.has(c.id)}<s class={["port", { taken: taken.has(c.id) }]} data-port={c.id}></s>{/if}</i>{/each}{/if}
      </div>
    </div>
  {/each}
{/snippet}

<div class={["stage well", { back: plan.back }]} style:--left={plan.left} bind:this={stage} role="img" aria-label={words}>
  <div class="stack">
    <div class="caption">Stack</div>
    {#each plan.frames as [key, f] (key)}
      {const does = $derived(frameFace(key))}
      <div class={["frame", { running: does.word === "running", none: !now.frames.has(key) }]} data-frame={f.title}>
        <div class="head">
          <b>{f.title}</b>{#if f.calls > 1}<span class="call">call {key.slice(key.lastIndexOf("/") + 1)}</span>{/if}
          <span class="does"><span class="now">{#if does.word}{does.word}{#if does.for}{" "}<code>{does.for}</code>{/if}{/if}</span><span class="room" aria-hidden="true">{f.widest.word}{#if f.widest.for}{" "}<code>{f.widest.for}</code>{/if}</span></span>
        </div>
        {#each f.slots as [id, first] (id)}
          {const { v: shown, kind, word } = $derived(slotFace(id, first))}
          <div class={["slot", shown.state, kind, { none: !now.slots.has(id) }]} data-slot={id} data-fresh={fresh.has(id)} onpointerenter={() => { over = id; }} onpointerleave={() => { over = undefined; }} role="presentation">
            <div class={["plate", { below: plan.wide.has(id), leads: plan.toSlot.has(id) }]}>
              <div class="about"><b>{shown.name}</b>{#if shown.type}{" "}<span>{#each shown.type.split(/(?<=[<,])/) as t, i}{#if i}<wbr />{/if}{t}{/each}</span>{/if}{#if plan.widest.get(id)}<em>{word || "\u00a0"}</em>{/if}</div>
              <div class="holds" style:--rooms={plan.rooms.get(id)}>
                {#each partsOf(shown) as p (p.key)}
                  {const side = $derived(p.port !== undefined && plan.toSlot.has(p.port))}
                  <div class={["part", p.state, { tally: p.name && !p.port && !p.field }]} data-field={p.field ? p.key : undefined}>
                    {#if side}<i class={["glow", kind, { on: taken.has(p.port!), dim: now.links.some(l => l.from === p.port && dim(l)) }]}></i><s class={["port", { taken: taken.has(p.port!) }]} data-port={p.port}></s>{/if}
                    {#if p.name}<em>{p.name}</em>{/if}
                    {#if p.state}<small>{p.state === "moved" ? "moved" : "not used"}</small>{:else if p.value !== undefined}{#key p.value}<span class="reading" in:change>{p.value}</span>{/key}{/if}
                    {#if p.port && !side}<s class={["port", { taken: taken.has(p.port) }]} data-port={p.port}></s>{/if}
                  </div>
                {/each}
              </div>
            </div>
          </div>
        {/each}
      </div>
    {/each}
  </div>
  <div class={["heap", { woven: plan.lanes }]} style:--lanes={plan.lanes}>
    {#if plan.heap.size}<div class="caption">Heap</div>{@render blocks(plan.heap)}{/if}
    {#if plan.fixed.size}<div class="caption">Program data</div>{@render blocks(plan.fixed)}{/if}
  </div>
  <svg aria-hidden="true">
    {#each ropes.all as c (c.key)}
      {const [core, width] = $derived(cable[c.kind])}
      <g data-cord={c.leaving ? undefined : `${c.from}>${c.to}`} data-behind={c.exit === undefined ? undefined : `${c.exit} ${c.a[0] - 16}`} class={{ dim: !c.leaving && dim(c) }} style:opacity={c.leaving ? c.fade : undefined}>
        {#if !c.leaving}<Socket cx={c.a[0]} cy={c.a[1]} r={10.3} />{#if c.exit !== undefined}<rect class="slit" x={c.exit - 3} y={c.a[1] - 9} width="6" height="18" rx="3" />{/if}{/if}
        <!-- between its jack and the edge of the plate, a cable to another variable runs behind the plate -->
        {#if c.exit !== undefined}<clipPath id="{uid}-{c.key}"><rect x="-50" y="-50" width={c.exit + 50} height="9999" /><rect x={c.a[0] - 16} y={c.a[1] - 20} width="40" height="40" /></clipPath>{/if}
        <g clip-path={c.exit === undefined ? undefined : `url(#${uid}-${c.key})`}>
        <Cord d={path(c)} {core} {width} dash={c.kind === "weak" || c.kind === "raw" ? "1 9" : undefined} pulse={c.leaving ? 0 : sent.get(c.key)} />
        {#if c.kind === "exclusive"}<path class="stripe" d={path(c)} />{/if}
        </g>
      </g>
    {/each}
    <!-- the ends lie on top of every cable, so that a cable that passes by never hides where another one is plugged in -->
    {#each ropes.all as c (c.key)}
      {const [core] = $derived(cable[c.kind])}
      {const { a, b } = $derived(c)}
      <g data-cable={c.leaving ? undefined : `${c.from}>${c.to}`} data-range={c.leaving || !c.range ? undefined : c.range.join("-")} data-kind={c.kind} class={{ dim: !c.leaving && dim(c) }} style:opacity={c.leaving ? c.fade : undefined}>
        {#if c.frames && !c.leaving}<g class="reach" style:--c={core}>{#if c.lead}<path d={c.lead} />{/if}{#each c.frames as f}<rect data-reach x={f.x} y={f.y} width={f.w} height={f.h} rx="6" />{/each}{#if c.tag}<g data-tag><rect class="tag" x={c.tag.x} y={c.tag.y} width={c.tag.w} height="15" rx="3" /><text x={c.tag.x + c.tag.w / 2} y={c.tag.y + 11.5}>{c.tag.name}</text></g>{/if}</g>{/if}
        <circle cx={a[0]} cy={a[1]} r={c.kind === "owns" ? 7.5 : 6.5} fill={core} stroke="#14181a" stroke-width="1.6" />
        <g transform="translate({b.join(" ")}){c.flip ? " scale(-1 1)" : ""}"><rect x="5" y="-3.5" width="8" height="7" rx="1" fill="#c9d1d3" stroke="#14181a" stroke-width="1" /><rect data-plug x="-9" y="-8" width="15" height="16" rx="4" fill={core} stroke="#14181a" stroke-width="1.6" /><path class="grip" d="M-4 -4v8M0 -4v8" /></g>
      </g>
    {/each}
  </svg>
  {#if plan.kinds.size}
    <ul class="key">{#each plan.kinds as k}<li><svg viewBox="0 0 30 12"><path d="M3 4Q15 13 27 4" stroke="#14181a" stroke-width={cable[k][1] * .7 + 2} /><path d="M3 4Q15 13 27 4" stroke={cable[k][0]} stroke-width={cable[k][1] * .7} stroke-dasharray={k === "weak" || k === "raw" ? "1 6" : undefined} /></svg>{k === "owns" ? "owns" : said[k]}</li>{/each}</ul>
  {/if}
</div>

<style>
  .stage { --lane: 14px; --beside-stack: max(44px, 28px + var(--left) * 12px); position: relative; display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, .88fr); gap: 0 clamp(30px, 9%, 64px); padding: 14px 16px 12px var(--beside-stack) }
  .stage.back { column-gap: clamp(52px, 11%, 72px) } /* room for the cables that go back */
  .caption { font: 600 14px/1.3 var(--f); font-stretch: 112%; margin-bottom: 9px } .heap .block + .caption { margin-top: 6px }
  .heap { margin: -14px -16px -12px -20px; padding: 14px 16px 12px 20px; border-radius: 0 9px 9px 0; background: radial-gradient(circle, light-dark(#0b10132b, #00000080) 0 1.4px, #0000 1.9px) 8px 8px / 16px 16px }
  /* Every call is one plate, and its variables are rows in it. A row is there from the start, and dark until its variable exists. */
  .frame { position: relative; border-radius: 9px; background: linear-gradient(var(--key), var(--key2)); box-shadow: inset 0 1px var(--shine), 0 0 0 1px light-dark(#0b10132e, #ffffff1c), 0 4px 0 light-dark(#a9b2b5, #0c0e0f), 0 8px 14px #0b10131f; transition: opacity .3s, translate .4s var(--out), box-shadow .3s }
  .frame + .frame { margin-top: 15px } .frame:last-child { margin-bottom: 12px } .running { box-shadow: inset 0 1px var(--shine), 0 0 0 2px light-dark(#1c2022, #d7dddb), 0 5px 0 light-dark(#a9b2b5, #0c0e0f), 0 8px 14px #0b10131f } .frame.none { opacity: 0; translate: -18px 0 }
  /* The lamp is centred over the jacks in the cells below it. */
  .head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 9px; padding: 8px 11px 7px } .head b { font: 640 15px/21px var(--fm); font-stretch: 88%; overflow-wrap: anywhere } .call { font: 500 13px/21px var(--fm); font-stretch: 82%; white-space: nowrap }
  .does { display: grid; margin-left: auto; font: 430 13px/21px var(--f); color: var(--mut); text-align: right } .does > * { position: relative; grid-area: 1 / 1; padding-right: 28px; overflow-wrap: anywhere } .does code { font-size: 11.3px } .room { visibility: hidden; order: -1 } /* so that nothing moves when the word changes. It comes first, because the line of the title follows the first one, and the word can be empty */
  /* The letters of the code font are taller, so at 11.3px they look as big as the 13px words beside them. */
  .now { transition: color .3s } .now:not(:empty)::before { content: ""; position: absolute; right: 5.5px; top: 5px; width: 10px; height: 10px; border-radius: 50%; background: light-dark(#0b101340, #ffffff33); box-shadow: 0 0 9px #27b56600; transition: background .3s, box-shadow .3s }
  .running .now { color: var(--ink) } .running .now::before { background: #27b566; box-shadow: 0 0 9px #27b56699 }

  .slot { --lit: var(--own); position: relative; min-height: 50px; box-shadow: inset 0 1px var(--line) }
  .slot::before { content: ""; position: absolute; inset: 1px 0 0; border-radius: inherit; background: light-dark(#0b10130f, #00000047); box-shadow: inset 0 2px 4px light-dark(#0b10131f, #0008); opacity: 0; transition: opacity .25s } .slot.none::before { opacity: 1 }
  .slot:last-child, .slot:last-child .plate { border-radius: 0 0 9px 9px }
  .plate { position: relative; isolation: isolate; display: grid; grid-template-columns: minmax(0, 1.14fr) minmax(0, 1fr); height: 100%; min-height: 50px; transition: translate .4s var(--out), opacity .25s }
  .plate::before { content: ""; position: absolute; z-index: -1; inset: 1px 0 0; border-radius: inherit; background: repeating-linear-gradient(-45deg, #0000 0 7px, light-dark(#0b10130d, #ffffff0a) 7px 8.5px); opacity: 0; transition: opacity .3s } /* the stripes of a variable that was moved */
  .moved .plate::before { opacity: 1 } .plate > *, .about b { transition: opacity .3s, text-decoration-color .3s }
  /* What is known about a variable stands on the left: its name, its type and its state. */
  .about { padding: 9px 7px 8px 11px; font: 430 13px/1.35 var(--fm); font-stretch: 80%; overflow-wrap: anywhere }
  .about b { margin-right: 3px; font: 640 16px/1.3 var(--fm); font-stretch: 88%; text-decoration: line-through 1.5px #0000 } .about span { display: inline-block; color: var(--mut) }
  .about em { display: block; position: relative; margin-top: 3px; padding-left: 16px; font: 560 13px/18px var(--f) }
  .about em::before { content: ""; position: absolute; left: 0; top: 4px; width: 10px; height: 10px; border-radius: 50%; background: light-dark(#0b101340, #ffffff33); box-shadow: inset 0 1px 2px #0006; transition: background .2s .4s, box-shadow .2s .4s, opacity .2s }
  .slot:not(.owns, .shared, .exclusive, .weak, .raw, .moved, .dropped) .about em::before { opacity: 0 }
  .owns .about em::before { background: var(--own); box-shadow: 0 0 9px #ff5f1f99 } .shared .about em::before, .exclusive .about em::before { background: #4b8df5; box-shadow: 0 0 9px #4b8df599 }
  /* What it holds stands on the right, in lit cells like those of the heap. They go dark when the value has moved away or the variable has ended. */
  .holds { display: grid; grid-template-columns: repeat(auto-fit, minmax(max(50px, 50% - 2px), 1fr)); gap: 4px; align-content: center; min-height: calc(var(--rooms) * 38px + 12px); padding: 8px 8px 8px 0 }
  .part { grid-column: 1 / -1; position: relative; isolation: isolate; display: flex; align-items: center; gap: 2px 7px; min-height: 34px; padding: 3px 8px; border-radius: 5px; font: 500 15px/1.3 var(--fm); font-stretch: 84%; color: var(--glow); background: light-dark(#0b10131a, #0000004d); box-shadow: inset 0 1px 3px light-dark(#0b101340, #000a); transition: color .3s }
  /* Numbers stand two in a row, and one alone fills it, so that every row of cells ends at the same line. */
  .tally { grid-column: auto; flex-wrap: wrap; column-gap: 3px; padding: 3px 6px } .part:not(.tally) + .tally:last-child { grid-column: 1 / -1 }
  .part::before { content: ""; position: absolute; z-index: -1; inset: 0; border-radius: inherit; background: linear-gradient(#191e20, #0f1214); box-shadow: inset 0 0 0 1px var(--hair), inset 0 0 0 1px #000, inset 0 2px 4px #000, 0 1px light-dark(#fff, #ffffff14); transition: opacity .3s }
  .part em { font: 430 13px/1.3 var(--fm); font-stretch: 80%; color: var(--com); text-decoration: line-through #0000; flex: none; max-width: 60%; overflow-wrap: break-word; transition: color .3s, text-decoration-color .3s } .part small { margin-left: auto; font: 13px/1 var(--f) } .reading { overflow-wrap: anywhere; text-wrap: balance; text-shadow: 0 0 10px #dff2b080; transition: text-shadow .3s } .part em + .reading { margin-left: auto; text-align: right }
  .part.moved em { text-decoration-color: currentColor }
  :is(.moved, .dropped) .part, .part.moved, .part.unused, :is(.moved, .dropped) .part em, .part.moved em { color: var(--mut) } :is(.moved, .dropped) .part::before, .part.moved::before, .part.unused::before { opacity: 0 } :is(.moved, .dropped) .reading { text-shadow: none }
  /* A cable to another variable runs out to the left behind the plate, and glows through it. Its cell is placed so that the glow passes between the name and the state. */
  .leads:not(.below) { overflow: clip; overflow-clip-margin: 2px } .leads .about { position: relative; z-index: 1 } .leads .about span { color: color-mix(in srgb, var(--ink) 65%, var(--mut)) } .leads .holds { align-content: start } .leads:not(.below) .holds { padding-top: 14px }
  .glow { position: absolute; z-index: -1; right: calc(100% - 12px); top: calc(50% - 2.5px); width: 600px; height: 5px; background: #4b8df5; box-shadow: 0 0 7px 2px #4b8df5, 0 0 18px 5px #4b8df599; opacity: 0; transition: opacity .3s } .glow.exclusive { top: calc(50% - 4px); height: 8px } .glow.on { opacity: .42; transition: opacity .4s .5s } .glow.dim { opacity: .1; transition: opacity .15s }
  .below .glow { width: 20px; clip-path: inset(-30px -30px -30px 0) } /* up to the edge of the plate, which doesn't clip here */
  .below { grid-template-columns: minmax(0, 1fr) } .below .about { padding-bottom: 5px } .below .holds { padding: 0 8px 8px }
  .port { display: inline-block; flex: none; width: 21px; height: 21px; border-radius: 50%; background: radial-gradient(circle, #050607 0 4.6px, #24292b 5px 5.2px, #98a3a7 5.8px 7.8px, #69757a 8.4px 10px, #0000 10.5px) } .part .port:first-child { margin: 0 2px 0 -5px } .part .port:last-child { margin: 0 -4px 0 auto } .part :is(.reading, small) + .port:last-child { margin-left: 0 }
  .moved, .dropped { --lit: var(--mut) } .shared, .exclusive { --lit: #4b8df5 } .moved .about b { opacity: .62; text-decoration-color: currentColor }
  .dropped .plate > * { opacity: .6 }
  .slot.none .plate { opacity: 0; translate: -26px 0; visibility: hidden; transition: translate .25s ease-in, opacity .2s, visibility 0s .25s }
  .frame.none .slot.none .plate { translate: 0; transition: opacity 0s .4s, visibility 0s .4s } .frame.none .slot::before { transition: opacity 0s .4s } /* a call that returns leaves in one piece */
  /* the ring around what changed. It fades in and out from wherever it is, so the next step can come at any moment */
  .slot::after { content: ""; position: absolute; z-index: 1; inset: 5px; border-radius: 7px; border: 2.5px solid var(--lit); opacity: 0; pointer-events: none; transition: opacity .35s, inset 0s .35s } .slot[data-fresh=true]::after { inset: 1px; opacity: 1; transition: opacity .2s, inset .25s var(--out) }

  /* a heap block is a row of lit cells: they come on one by one, and go dark when the block is freed */
  .block { margin-bottom: 22px; transition: opacity .3s } .block small { display: flex; gap: 8px; align-items: center; font-size: 13px; min-height: 22px; color: var(--mut); margin-bottom: 4px }
  .count { font: 560 13px/1 var(--fm); font-stretch: 85%; background: var(--lcd); color: var(--lcdink); padding: 5px 7px; border-radius: 4px; box-shadow: inset 0 0 0 1px var(--lcdedge); animation: count .4s var(--out) } @keyframes count { from { scale: 1.2 } }
  .cells { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; max-width: min(216px, 100% - var(--beside)) } .heap { --beside: 0px } .woven { --beside: calc(20px + var(--lanes) * var(--lane)) } /* room for the cables from block to block */
  .cells i { position: relative; isolation: isolate; font: 560 17px/1 var(--fm); min-height: 42px; display: grid; place-items: center; border-radius: 5px; background: light-dark(#0b10131a, #0000004d); color: var(--glow); box-shadow: inset 0 1px 3px light-dark(#0b101340, #000a) }
  .cells i::before { content: ""; position: absolute; z-index: -1; inset: 0; border-radius: inherit; background: linear-gradient(#191e20, #0f1214); box-shadow: inset 0 0 0 1px var(--hair), inset 0 0 0 1px #000, inset 0 2px 4px #000, 0 1px light-dark(#fff, #ffffff14); transition: opacity .3s calc(var(--i) * 40ms) } .freed i::before { opacity: 0 } /* the lit cell, over the dark one */
  .cells u { text-decoration: none; text-shadow: 0 0 10px #dff2b080; transition: opacity .22s calc(.12s + var(--i) * 45ms), scale .3s calc(.12s + var(--i) * 45ms) var(--snap) }
  .cells .named { grid-column: 1 / -1; display: flex; align-items: center; gap: 10px; padding: 0 12px; font-size: 14px; font-stretch: 82% } .named u { margin-left: auto; line-height: 1.15; text-align: right; text-wrap: balance } .cells em { font-style: normal; color: var(--com) } .named .port { margin: 0 -4px 0 0 } .named .port:first-child:not(:last-child) { margin: 0 0 0 -4px }
  .crowded { row-gap: 22px; padding-top: 14px } /* room for name tags */
  .reach path, .reach rect { fill: none; stroke: var(--c); stroke-width: 2.6; stroke-linejoin: round; animation: found .3s .45s both } @keyframes found { from { opacity: 0 } }
  .reach .tag { fill: var(--c); stroke: none } .reach text { font: 640 12px/1 var(--fm); font-stretch: 80%; text-anchor: middle; fill: #0b1013 }

  .block.none { opacity: 0 } .none u, .freed u { opacity: 0; scale: .3 }
  .cells em, .cells .port { transition: opacity .3s } .freed em { opacity: 0 } .freed .port { opacity: .3 } .taken { background: none }

  .stage > svg { position: absolute; z-index: 2; inset: 0; width: 100%; height: 100%; pointer-events: none; overflow: visible } g { transition: opacity .15s } .dim { opacity: .16 }
  .slit { fill: #07090a; stroke: #98a3a7; stroke-width: 1.4 }
  .stripe, .grip, .key path { fill: none; stroke-linecap: round } .stripe { stroke: #fff; stroke-width: 2.2; opacity: .8 } .grip { stroke: #0b101399; stroke-width: 1.4 }
  .key { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 4px 20px; margin-top: 6px; font-size: 13px; color: var(--mut) } .key li { display: flex; align-items: center; gap: 8px } .key svg { width: 30px }
  @media (max-width: 640px) { .stage { --beside-stack: max(38px, 28px + var(--left) * 12px); padding: 12px 10px 12px var(--beside-stack); gap: 0 26px } .heap { margin: -12px -10px -12px -14px; padding: 12px 10px 12px 14px } .head { padding-inline: 8px } .cells i { font-size: 15px; min-height: 36px } }
  /* in a narrow column, a heap with cables beside it gets more of the width */
  /* a name is level with its value where that is one plain cell beside it */
  @container drawing (min-width: 400.1px) { .plate:has(.part:only-child):not(.below, :has(.port)) { .about { padding-top: 14px } .holds { align-content: start } } }
  @container drawing (max-width: 540px) {
    .head { padding-left: 9px } .about { padding-left: 9px; font-stretch: 76% } .about em { font-stretch: 90% }
    .stage:has(.woven) { --lane: 10px; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr) } .woven { --beside: calc(12px + var(--lanes) * var(--lane)) } .woven .named { padding: 0 8px; gap: 4px; font-stretch: 75% }
    .block small { flex-wrap: wrap; gap: 4px 6px } .count { white-space: nowrap }
  }
  @container drawing (max-width: 400px) {
    .stage:has(.woven) { grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr) }
    /* no room for two columns: the value stands below the name */
    .plate { grid-template-columns: minmax(0, 1fr) } .plate .about { padding-bottom: 5px } .plate .holds, .leads:not(.below) .holds { padding: 0 7px 8px }
  }
</style>
