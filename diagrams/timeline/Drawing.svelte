<script lang="ts">
  import { tick } from "svelte";
  import Cord from "../../engine/app/parts/Cord.svelte";
  import { still } from "../../engine/app/ropes.svelte.ts";
  import type { Chart, Scene } from "./diagram.ts";
  import { changes, holdsAt, record, stateAt, type Stretch } from "./tape.ts";
  let { chart, scenes, at }: { chart: Chart; scenes: Scene[]; at: number } = $props();

  const TRACK = 26, HOLD = 19, NAME = 25, LETTER = 7.3, AFTER = .82; // heights: the track itself, one thing that it holds, its name when that stands above. LETTER = how wide one is in what is written above a track. AFTER = how much of the room of a moment comes after it, so that what begins there can be read at once
  let width = $state(600), window = $state<HTMLElement>();
  const tape = $derived(record(chart)), until = $derived(scenes[at].until);
  const lanes = $derived(chart.groups.flatMap(g => g.lanes)), nameOf = (id: string) => lanes.find(l => l.id === id)?.name ?? id, thing = (id: string) => chart.things?.find(t => t.id === id)?.name ?? id;
  const list = (names: string[]) => names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

  // ---- where a moment is. Without a clock, every moment gets the same room, so that nothing happens too close together
  const moments = $derived([...new Set([...changes(tape), ...[...tape.lanes.values()].flatMap(all => all.flatMap(s => s.from > 0 ? s.from : []))])].filter(m => m < tape.end).sort((a, b) => a - b));
  const longest = $derived(Math.min(150, 44 + 8.6 * Math.max(...lanes.map(l => Math.max(l.name.length, (l.note?.length ?? 0) * .8)))));
  const beside = $derived(width >= 620 || (width >= 440 && longest < width * .26)), names = $derived(beside ? longest : 0);
  const reel = $derived(Math.max(width - names, chart.clock ? 300 : 30 + moments.length * 50)); // when time does not fit, it scrolls inside the picture
  const LEFT = 14, room = $derived(reel - LEFT - 16);
  const x = (t: number) => {
    if (chart.clock) return LEFT + room * Math.min(1, t / tape.end);
    const i = moments.findIndex(m => m > t), n = i < 0 ? moments.length : i, on = moments[n - 1] === t;
    return LEFT + room * (t <= 0 && !on ? 0 : on ? n - AFTER : n) / moments.length;
  };
  const head = $derived(chart.clock ? x(until) : LEFT + room * moments.filter(m => m <= until).length / moments.length);
  const scale = $derived.by(() => { // a round number of marks for a clock
    if (!chart.clock) return [];
    const step = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find(s => tape.end / s <= room / 62) ?? tape.end;
    return Array.from({ length: Math.floor(tape.end / step) + 1 }, (_, i) => i * step);
  });

  // ---- what is written on a lane, and how much room it has until the next words come
  const why = (s: Stretch): string => s.state === "wants" ? `wants ${thing(s.of![0])}` : s.state === "waits" ? s.of && s.why !== "the answer" ? `waits for ${list(s.of.map(nameOf))}` : s.why ? `waits for ${s.why.replace(/^for /, "")}` : "waits" : "";
  type Words = { at: number; text: string; kind: string; to?: number }; // to = when what they say is over
  const lines = (text: string, wide: number) => { let n = 1, used = 0; for (const w of text.split(" ")) { const need = w.length * LETTER; if (used && used + LETTER + need > wide) { n++; used = need; } else used += (used ? LETTER : 0) + need; } return n; };
  const words = $derived(new Map(lanes.map(l => {
    const from = tape.marks.filter(m => m.lane === l.id && m.kind === "work").map((m): Words => ({ at: m.at, text: m.text, kind: "work" }));
    const got = tape.deeds.filter(d => d.lane === l.id && d.does === "received").map((d): Words => ({ at: d.at, text: `gets ${d.text}`, kind: "got" }));
    const told = tape.links.flatMap((k): Words[] => k.kind === "wake" && k.to === l.id && k.text ? [{ at: k.at, text: k.text, kind: "wake" }] : k.from === l.id && k.text && k.kind !== "wake" ? [{ at: k.at, text: `${{ send: "sends", ask: "asks:", answer: "answers:", start: "", drop: "" }[k.kind]} ${k.text}`, kind: "told" }] : []);
    const waits = tape.lanes.get(l.id)!.flatMap((s): Words[] => why(s) && s.why !== "the answer" ? [{ at: s.from, text: why(s), kind: "wait", to: s.to }] : []);
    const all = [...from, ...got, ...told, ...waits].sort((a, b) => a.at - b.at), merged: Words[] = [];
    for (const w of all) { const last = merged.at(-1); if (last?.at === w.at) { last.text += `, ${w.text}`; last.to ??= w.to; } else merged.push({ ...w }); }
    // each has the room until the next one. One that needs more moves to the left, as far as the one before leaves room
    const place = (id: string) => lanes.findIndex(o => o.id === id), own = place(l.id), passes = tape.links.filter(k => Math.min(place(k.from), place(k.to)) < own && Math.max(place(k.from), place(k.to)) >= own).map(k => k.at); // cords that cross what is written above this lane
    let taken = 0;
    const shift = chart.clock ? 6 : -4;
    const placed = merged.map((w, i) => {
      const from = x(w.at) + shift, to = Math.min(merged[i + 1] ? x(merged[i + 1].at) + shift : reel, ...passes.filter(t => t > w.at).map(t => x(t) - 18)) - 6, all = w.text.length * LETTER + 2, word = Math.max(...w.text.split(" ").map(p => p.length)) * LETTER + 2, wide = Math.max(word, Math.min(all, all / 2 + 3 * LETTER));
      const left = Math.max(Math.min(from, to - wide), Math.min(from, taken)), room = Math.max(to - left, 40);
      taken = left + Math.min(room, all) + 8;
      return { ...w, left, room: Math.max(Math.min(room, all + 6), Math.min(room, x(w.to ?? w.at) - left)), lines: Math.min(4, lines(w.text, room)) };
    });
    return [l.id, placed] as const;
  })));

  // ---- the rows, from top to bottom
  const holds = $derived(new Map(lanes.map(l => [l.id, [...new Set(tape.holds.filter(h => h.lane === l.id).map(h => h.thing))]])));
  const rows = $derived.by(() => {
    let y = chart.clock ? 26 : 8;
    const groups: { name?: string; y: number; turns?: boolean }[] = [], all: { lane: (typeof lanes)[number]; y: number; track: number; end: number; cord: string }[] = [];
    let n = 0;
    for (const g of chart.groups) {
      if (g.name) { groups.push({ name: g.name, y }); y += 30; }
      for (const lane of g.lanes) {
        const above = 6 + 14 * Math.max(1, ...words.get(lane.id)!.map(w => w.lines)), track = y + (beside ? 0 : NAME) + above, end = track + TRACK + holds.get(lane.id)!.length * HOLD;
        all.push({ lane, y, track, end, cord: `var(--cord-${n++ % 6 + 1})` });
        y = end + 8;
      }
      y += 8;
    }
    return { groups, all, height: y };
  });
  const row = (id: string) => rows.all.find(r => r.lane.id === id)!, middle = (id: string) => row(id).track + TRACK / 2;
  const cord = (from: string, to: string, t: number) => { const a = middle(from), b = middle(to), px = x(t), out = Math.min(px - 4, 9 + Math.min(14, Math.abs(b - a) / 14)); return `M${px} ${a}C${px - out} ${a + (b - a) * .3} ${px - out} ${a + (b - a) * .7} ${px} ${b}`; }; // to the left, because what is written about a moment begins there and goes to the right
  const news = $derived(at ? scenes[at - 1].until : -1);
  // from where to where a stretch is drawn. What was so before the first moment comes in from the edge
  const stretches = $derived(rows.all.map(r => ({ ...r, parts: tape.lanes.get(r.lane.id)!.filter(s => s.to > s.from || s.state === "ended" || s.state === "dropped").map((s, i, all) => {
    const over = s.state === "ended" || s.state === "dropped", a = s.from || chart.clock || tape.before.get(r.lane.id) !== s.state ? x(s.from) : 0;
    return { ...s, a, b: over ? a : Math.max(a, chart.clock || all[i + 1] ? x(s.to) : reel) };
  }) })));
  const forever = $derived(new Set(until >= Math.max(...chart.events.map(e => e.at)) ? tape.stuck : []));

  // ---- the same in words
  const code = (name: string) => `\`${name}\``; // what a lane can have stands in the font of code
  const reading = (id: string, t: number) => {
    const s = stateAt(tape, id, t), has = holdsAt(tape, id, t).map(h => code(thing(h.thing))), stuck = t >= Math.max(...chart.events.map(e => e.at)) && tape.stuck.includes(id);
    const text = { none: "not started yet", works: s.why ? `is busy: ${s.why}` : "is working", waits: why(s) || "waits", wants: `wants ${s.of ? code(thing(s.of[0])) : ""}, which ${s.of ? s.of[1] === id ? "it has itself" : `${nameOf(s.of[1])} has` : "is taken"}`, ready: "could go on, but it is not its turn", idle: "does nothing until it is asked", ended: "has finished", dropped: "was dropped halfway" }[s.state];
    return { state: s.state, stuck, text: `${text}${has.length ? `. Has ${list(has)}` : ""}${stuck ? ". Can never go on" : ""}` };
  };
  const readings = $derived(lanes.map(l => ({ lane: l, ...reading(l.id, until) })));
  const sayings = $derived(lanes.map(l => [...new Set(scenes.map(s => reading(l.id, s.until).text))]));
  const spoken = $derived(`${chart.clock ? `After ${until} ${chart.clock}. ` : ""}${readings.map(r => `${r.lane.name} ${r.text.replaceAll("`", "")}`).join(". ")}.`);
  // the key explains only what is somewhere in this picture
  const kinds = $derived(new Set([...tape.lanes.values()].flatMap(all => all.filter(s => s.to > s.from || s.state === "dropped" || s.state === "ended").map(s => s.state === "wants" ? "waits" : s.state))));

  // keeps the present in view
  $effect(() => { void at; const to = head; tick().then(() => { if (window && window.scrollWidth > window.clientWidth) window.scrollTo({ left: to - window.clientWidth * .72, behavior: still() ? "auto" : "smooth" }); }); });
</script>

{#snippet sign(state: string)}
  {#if state === "works"}<rect x="-12" y="-5" width="24" height="10" rx="2" class="s-works" />
  {:else if state === "waits"}<path d="M-12 0H12" class="s-waits" />
  {:else if state === "idle"}<path d="M-12 0H12" class="s-idle" />
  {:else if state === "ready"}<rect x="-11" y="-4.500" width="22" height="9" rx="2" class="s-ready" />
  {:else if state === "ended"}<path d="M-12 0H3M3 -7V7" class="s-ended" />
  {:else if state === "dropped"}<path d="M-6 -6 6 6M6 -6 -6 6" class="s-dropped" />
  {:else if state === "stuck"}<path d="M-12 0H1" class="s-waits" /><rect x="1" y="-8" width="6" height="16" rx="1.500" class="s-stop" />
  {:else if state === "holds"}<rect x="-12" y="-5" width="24" height="10" rx="2" class="s-holds" />{/if}
{/snippet}

<div class="timeline" bind:clientWidth={width}>
  <div class={["recorder", { beside }]} style:--names="{names}px">
    {#if beside}<div class="labels" style:height="{rows.height}px">{#each rows.all as r (r.lane.id)}<div class="name" style:top="{r.track + TRACK / 2}px"><i style:background={r.cord}></i><div><b>{r.lane.name}</b>{#if r.lane.note}<small>{r.lane.note}</small>{/if}</div></div>{/each}</div>{/if}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (it scrolls when time does not fit, so the keyboard has to reach it) -->
    <div class="window" bind:this={window} tabindex={reel > width - names + 1 ? 0 : undefined} role="img" aria-label={spoken}>
      <div class="reel" style:width="{reel}px" style:height="{rows.height}px" data-until={until}>
        {#each scale as s, i}<span class={["tick", { first: !i, last: i === scale.length - 1 }]} style:left="{x(s)}px"><i style:height="{rows.height - 24}px"></i>{s}{s === scale.at(-1) ? ` ${chart.clock}` : ""}</span>{/each}
        {#each rows.groups as g}<div class="group" style:top="{g.y}px"><b>{g.name}</b></div>{/each}
        {#each rows.all as r (r.lane.id)}
          <div class="groove" style:top="{r.track}px" style:height="{TRACK}px"></div>
        {/each}
        <!-- only what has happened so far is uncovered -->
        <div class="shown" style:clip-path="inset(-4px calc(100% - {head}px) -4px 0)" data-uncovered>
          {#each stretches as r (r.lane.id)}
            {#each r.parts as s}
              <i class={["part", s.state, { busy: s.why && s.state === "works" }]} data-part="{r.lane.id} {s.from}-{s.to} {s.state}" style:left="{s.a}px" style:width="{s.b - s.a}px" style:top="{r.track}px" style:height="{TRACK}px"></i>
            {/each}
            {#each holds.get(r.lane.id)! as t, i (t)}{#each tape.holds.filter(h => h.lane === r.lane.id && h.thing === t && h.to > h.from) as h}
              <i class="hold" data-hold="{r.lane.id} {t} {h.from}-{h.to}" style:left="{x(h.from)}px" style:width="{(h.to >= tape.end && !chart.clock ? reel : x(h.to)) - x(h.from)}px" style:top="{r.track + TRACK + 3 + i * HOLD}px" style:height="{HOLD - 5}px"><span>{thing(t)}</span></i>
            {/each}{/each}
          {/each}
        </div>
        <!-- signs stand on a moment, so they are uncovered a little further, and never before their time -->
        <div class="shown" style:clip-path="inset(-4px calc(100% - {head + 9}px) -4px 0)" data-uncovered>
          <svg aria-hidden="true" width={reel} height={rows.height}>
            {#each tape.links as k, i (i)}
              {const fresh = $derived(k.at > news && k.at <= until)}
              <g class={{ later: k.at > until }} data-link="{k.kind} {k.from}>{k.to}"><Cord d={cord(k.from, k.to, k.at)} core={row(k.from).cord} width={5} pulse={fresh ? `${i}` : undefined} />
                <circle class="plug" cx={x(k.at)} cy={middle(k.from)} r="5" fill={row(k.from).cord} /><path class="tip" d="M{x(k.at) - 6} {middle(k.to) + (middle(k.to) > middle(k.from) ? -9 : 9)}l6 {middle(k.to) > middle(k.from) ? 9 : -9} 6 {middle(k.to) > middle(k.from) ? -9 : 9}" /></g>
            {/each}
            {#each stretches as r (r.lane.id)}{#each r.parts as s}
              {#if s.from > until}<!-- not yet -->{:else if s.state === "ended"}<path class="s-ended" d="M{x(s.from)} {r.track + 3}v{TRACK - 6}" />
              {:else if s.state === "dropped"}<path class="s-dropped" d="M{x(s.from) - 7} {r.track + TRACK / 2 - 7}l14 14m0 -14l-14 14" />{/if}
            {/each}{/each}
            {#each tape.marks.filter(m => m.kind === "work" && m.at <= until) as m}<circle class="mark" cx={x(m.at)} cy={middle(m.lane)} r="4.500" />{/each}
          </svg>
        </div>
        <div class="head" style:translate="{head}px 0" style:height="{rows.height - (chart.clock ? 20 : 4)}px" style:top="{chart.clock ? 20 : 4}px"></div>
        {#each rows.all as r (r.lane.id)}{#each words.get(r.lane.id)! as w}
          <span class={["words", w.kind, { on: w.at <= until }]} data-words style:left="{w.left}px" style:width="{w.room}px" style:bottom="{rows.height - r.track + 1}px"><i>{w.text}</i></span>
        {/each}{/each}
        {#each rows.all.filter(r => forever.has(r.lane.id)) as r (r.lane.id)}<i class="stop" data-stop={r.lane.id} style:left="{head - 7}px" style:top="{r.track - 2}px" style:height="{TRACK + 4}px"></i>{/each}
      </div>
    </div>
    <!-- these stay where they are while time scrolls -->
    {#if !beside}{#each rows.all as r (r.lane.id)}<div class="name above" style:top="{r.y}px"><i style:background={r.cord}></i><b>{r.lane.name}</b>{#if r.lane.note}<small>{r.lane.note}</small>{/if}</div>{/each}{/if}
  </div>
  <ul class="now" aria-hidden="true">
    {#each readings as r, i (r.lane.id)}<li class={[r.state, { stuck: r.stuck }]} data-reading={r.lane.id}><svg viewBox="-13 -9 26 18">{@render sign(r.stuck ? "stuck" : r.state === "wants" ? "waits" : r.state)}</svg><b>{r.lane.name}</b><span class="stack">{#each sayings[i] as text}<span class={{ on: text === r.text }}>{#each text.split("`") as part, n}{#if n % 2}<code>{part}</code>{:else}{part}{/if}{/each}</span>{/each}</span></li>{/each}
  </ul>
  <ul class="key">
    {#each [["works", "working"], ["waits", "waiting"], ["ready", "ready, but not its turn"], ["idle", "not asked for anything"], ["holds", "has this"], ["ended", "finished"], ["dropped", "dropped halfway"], ["stuck", "can never go on"]] as [k, text]}
      {#if kinds.has(k as any) || (k === "holds" && tape.holds.length) || (k === "stuck" && tape.stuck.length)}<li><svg viewBox="-14 -10 28 20" aria-hidden="true">{@render sign(k)}</svg>{text}</li>{/if}
    {/each}
  </ul>
</div>

<style>
  .recorder { position: relative; background: var(--code); border-radius: 8px; box-shadow: inset 0 3px 7px #000a, 0 1px var(--shine), inset 0 0 0 1px var(--hair); overflow: hidden; color: var(--cink) } .recorder.beside { display: grid; grid-template-columns: var(--names) minmax(0, 1fr) }
  .labels { position: relative; box-shadow: 1px 0 #ffffff1c } .window { overflow-x: auto; overflow-y: hidden; scrollbar-width: thin; scrollbar-color: #5c6669 #0000 } .window:focus-visible { outline-offset: -3px } .reel { position: relative }
  .name { position: absolute; left: 10px; right: 4px; translate: 0 -50%; display: flex; gap: 8px; align-items: center; line-height: 1.25 } .name b { font: 620 13.5px/1.25 var(--fm); font-stretch: 80%; overflow-wrap: anywhere } .name small { display: block; font-size: 12px; color: var(--rmut) } .name.above { right: auto; left: 4px; translate: 0; height: 23px; padding: 0 7px 0 6px; gap: 7px; white-space: nowrap; background: var(--code); border-radius: 4px; pointer-events: none } .above small { display: inline }
  .name i { flex: none; width: 14px; height: 14px; border-radius: 50%; border: 3px solid #14181a; box-shadow: 0 0 0 1.5px #ffffff59 }
  .group { position: absolute; left: 0; right: 0 } .group b { position: sticky; left: 10px; display: inline-block; font: 640 14px/28px var(--f); font-stretch: 108%; color: var(--cink) }
  .groove { position: absolute; left: 0; right: 0; background: #ffffff0b; box-shadow: inset 0 1px 0 #0006, inset 0 -1px 0 #ffffff0f }
  .tick { position: absolute; top: 5px; translate: -50% 0; font: 500 11.5px/1 var(--fm); font-stretch: 80%; color: var(--rmut); white-space: nowrap } .tick.first { translate: -5px 0 } .tick.last { translate: calc(-100% + 7px) 0 } .tick i { position: absolute; top: 15px; left: 50%; width: 1px; background: #ffffff14 } .tick.first i { left: 5px } .tick.last i { left: calc(100% - 7px) }
  .shown { position: absolute; inset: 0; transition: clip-path .5s var(--out) } .shown svg { position: absolute; inset: 0; overflow: visible } .later { visibility: hidden }
  .part, .hold { position: absolute } .part::before { content: ""; position: absolute; inset: 7px 0 }
  .works::before { background: #cfd6d5; box-shadow: inset 0 2px #fff9, inset 0 -2px #0003 } .works.busy::before { inset: 4px 0 } .waits::before, .wants::before { inset: calc(50% - 1.5px) 0 auto; border-top: 3px dotted #aeb7ba } .idle::before { inset: calc(50% - .75px) 0 auto; border-top: 1.5px solid #7d8689 } .ready::before { border: 1.5px solid #aeb7ba; border-radius: 3px }
  .hold { background: var(--own); border-radius: 3px; box-shadow: inset 0 1px #fff6, inset 0 -1px #0004; transition: none } .hold span { position: sticky; left: 0; padding: 0 4px; display: inline-block; font: 640 11.5px/14px var(--fm); font-stretch: 78%; color: #14181a; white-space: nowrap; vertical-align: top }
  .words { position: absolute; font: 520 12px/14px var(--fm); font-stretch: 76%; max-height: 56px; overflow: clip; overflow-wrap: anywhere; text-shadow: 0 0 2px var(--code), 0 0 3px var(--code), 0 0 4px var(--code), 0 0 5px var(--code); opacity: 0; transition: opacity .2s .2s } .words.on { opacity: 1 } .words i { position: sticky; left: 6px; display: inline-block; font-style: normal } .words.wait { color: #c3cbcd }
  .plug { stroke: #14181a; stroke-width: 1.6 } .tip { fill: none; stroke: #fff; stroke-width: 2.6; stroke-linecap: round; stroke-linejoin: round } .mark { fill: #14181a; stroke: #fff; stroke-width: 2.2 }
  .s-works { fill: #cfd6d5 } .s-waits { stroke: #aeb7ba; stroke-width: 3; stroke-dasharray: .1 5.5; stroke-linecap: round; fill: none } .s-idle { stroke: #7d8689; stroke-width: 1.6 } .s-ready { fill: none; stroke: #aeb7ba; stroke-width: 1.6 } .s-ended { fill: none; stroke: var(--cink); stroke-width: 3; stroke-linecap: round } .s-dropped { fill: none; stroke: var(--errc); stroke-width: 3.4; stroke-linecap: round } .s-stop { fill: var(--errc) } .s-holds { fill: var(--own) }
  .stop { position: absolute; width: 7px; border-radius: 2px; background: var(--errc); box-shadow: 0 0 0 2px var(--code); animation: land .25s .4s var(--out) both } @keyframes land { from { opacity: 0; translate: 14px 0 } }
  .head { position: absolute; left: -1px; width: 2px; background: var(--glow); transition: translate .5s var(--out); box-shadow: 0 0 8px #dff2b066 } .head::before { content: ""; position: absolute; top: 0; left: -5px; border: 6px solid #0000; border-top: 8px solid var(--glow); border-bottom: 0 }
  .now { display: grid; gap: 6px; margin-top: 14px } .now li { display: grid; grid-template-columns: 30px auto minmax(0, 1fr); gap: 0 9px; align-items: baseline; font-size: 15px; line-height: 1.4 } .now svg { width: 30px; height: 21px; padding: 2px; border-radius: 4px; background: var(--code); align-self: start } .now b { font: 600 14px/1.5 var(--fm); font-stretch: 82%; white-space: nowrap }
  .now .none, .now .idle, .now .ended { color: var(--mut) } .now .stuck { color: var(--err); font-weight: 560 } .stack { display: grid } .stack code { font: 560 14px/1 var(--fm); font-stretch: 82% } .stack > span { grid-area: 1 / 1 } .stack > :not(.on) { visibility: hidden }
  .key { display: flex; flex-wrap: wrap; gap: 4px 18px; margin-top: 12px; font-size: 13px; color: var(--mut) } .key li { display: flex; gap: 6px; align-items: center } .key svg { width: 26px; height: 18px; padding: 1px; border-radius: 4px; background: var(--code) }
  @media (max-width: 640px) { .now li { grid-template-columns: 30px minmax(0, 1fr) } .now .stack { grid-column: 2 } }
</style>
