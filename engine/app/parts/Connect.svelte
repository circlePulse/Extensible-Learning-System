<script lang="ts">
  import { onMount, untrack } from "svelte";
  import type { Answer, Grade, QuestionView } from "../../questions.ts";
  import { path, Ropes, type Point, type Wanted } from "../ropes.svelte.ts";
  import Cord from "./Cord.svelte";
  import Markdown from "./Markdown.svelte";
  import Socket from "./Socket.svelte";
  let { question, shown, busy, onanswer }: { question: Extract<QuestionView, { kind: "connect" }>; shown?: { answer: Answer; grade: Grade }; busy: boolean; onanswer: (pairs: [number, number][]) => void } = $props();

  let pairs = $state<[number, number][]>([]);
  let held = $state<number>(); // the left item whose cable is in the learner's hand
  let hand = $state<Point>();
  let stage = $state<HTMLDivElement>()!;
  let size = $state(0); // changes when the layout does, so the cables are measured again

  const all = $derived(shown ? shown.answer.pairs ?? [] : pairs);
  const right = (l: number, r: number) => !!shown?.grade.pairs?.some(p => p[0] === l && p[1] === r);
  onMount(() => { const o = new ResizeObserver(() => { size++; }); o.observe(stage); document.fonts.ready.then(() => { size++; }); return () => { o.disconnect(); ropes.stop(); }; });

  function jack(side: string, at: number): Point {
    const s = stage.getBoundingClientRect(), r = stage.querySelector(`[data-${side}="${at}"] .jack`)!.getBoundingClientRect();
    return [r.left + r.width / 2 - s.left, r.top + r.height / 2 - s.top];
  }
  // every item on the left has a cable of its own, which keeps its colour until the answer is judged
  type Lead = Wanted & { from: number; state: "" | "right" | "wrong"; held: boolean };
  const ropes = new Ropes<Lead>();
  let was = 0;
  $effect(() => {
    if (!size) return;
    const resized = size !== was, leads: Lead[] = all.map(([l, r]) => ({ key: `${l}`, from: l, a: jack("left", l), b: jack("right", r), slack: .8, state: shown ? right(l, r) ? "right" : "wrong" : "", held: false }));
    if (held !== undefined) { const a = jack("left", held); leads.push({ key: `${held}`, from: held, a, b: hand ?? [a[0] + 34, a[1] + 20], slack: .8, state: "", held: true }); }
    was = size;
    untrack(() => ropes.set(leads, !resized && !(held !== undefined && hand)));
  });
  const colour = (r: { from: number; state: string }) => r.state === "right" ? "#27b566" : r.state === "wrong" ? "#e5533b" : `var(--cord-${question.left.findIndex(i => i.at === r.from) % 6 + 1})`;

  function take(l: number) { pairs = pairs.filter(p => p[0] !== l); held = held === l ? undefined : l; hand = undefined; }
  function plug(r: number) { if (held === undefined) return; pairs = [...pairs, [held, r]]; held = undefined; hand = undefined; }
  function move(e: PointerEvent) { if (held === undefined) return; const s = stage.getBoundingClientRect(); hand = [e.clientX - s.left, e.clientY - s.top]; }

  // A cable can also be dragged. Letting go over an item on the right plugs it in there.
  let pulled: { l: number; x: number; y: number; far: boolean } | undefined, dragged = false;
  function grab(e: PointerEvent, l: number) { if (e.button === 0 && !shown && !busy) { pulled = { l, x: e.clientX, y: e.clientY, far: false }; dragged = false; } }
  function drag(e: PointerEvent) {
    if (pulled && !pulled.far && Math.hypot(e.clientX - pulled.x, e.clientY - pulled.y) > 7) { pulled.far = dragged = true; held = undefined; take(pulled.l); }
    move(e);
  }
  function drop(e: PointerEvent) {
    if (pulled?.far) { const over = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-right]"); if (over && stage.contains(over)) plug(+over.dataset.right!); else { held = undefined; hand = undefined; } }
    pulled = undefined;
  }
  const text = (side: "left" | "right", at: number) => question[side].find(i => i.at === at)!.text;
</script>

<svelte:window onpointermove={drag} onpointerup={drop} onpointercancel={() => { pulled = undefined; held = undefined; hand = undefined; }} />
<p class="small">{shown ? "" : held === undefined ? "Drag a cable from the left to its match on the right, or press one and then the other." : "Now press its match on the right."}</p>
<div class={["bay", { holding: held !== undefined }]} bind:this={stage}>
  <ul>
    {#each question.left as i (i.at)}
      <li><button data-left={i.at} data-text={i.text} class={{ held: held === i.at }} aria-pressed={held === i.at} disabled={!!shown || busy} onpointerdown={e => grab(e, i.at)} onclick={() => { if (dragged) dragged = false; else take(i.at); }}><span><Markdown inline text={i.text} /></span><i class={["jack", { taken: held === i.at || all.some(p => p[0] === i.at) }]}></i></button></li>
    {/each}
  </ul>
  <ul>
    {#each question.right as i (i.at)}
      <li><button data-right={i.at} data-text={i.text} disabled={!!shown || busy || held === undefined} onclick={() => plug(i.at)}><i class={["jack", { taken: all.some(p => p[1] === i.at) }]}></i><span><Markdown inline text={i.text} /></span></button></li>
    {/each}
  </ul>
  <svg aria-hidden="true">
    {#each ropes.all as r (`${r.key}${r.leaving ? "-out" : ""}`)}
      <g style:opacity={r.leaving ? r.fade : undefined}>{#if !r.leaving}<Socket cx={r.a[0]} cy={r.a[1]} r={11.6} />{#if !r.held}<Socket cx={r.b[0]} cy={r.b[1]} r={11.6} />{/if}{/if}<Cord d={path(r)} core={colour(r)} width={6.5} dash={r.state === "wrong" ? "9 9" : undefined} />{#each [r.a, r.b] as [x, y]}<circle cx={x} cy={y} r="7" fill={colour(r)} />{/each}</g>
    {/each}
  </svg>
</div>
<ul class="hidden">{#each all as [l, r]}<li>{text("left", l)} is connected to {text("right", r)}</li>{/each}</ul>
{#if shown && !shown.grade.correct}
  <ul class="fixes">{#each shown.grade.pairs?.filter(([l, r]) => !all.some(p => p[0] === l && p[1] === r)) ?? [] as [l, r]}<li><i></i><span><Markdown inline text={text("left", l)} /> goes to: <Markdown inline text={text("right", r)} /></span></li>{/each}</ul>
{/if}
{#if !shown}<p class="send"><button class="button" disabled={pairs.length < question.left.length || busy} onclick={() => onanswer(pairs)}>Check answer</button></p>{/if}

<style>
  .bay { position: relative; display: grid; grid-template-columns: 1fr 1fr; gap: 0 clamp(48px, 15%, 130px); padding: 16px; border-radius: 9px; background: radial-gradient(circle, light-dark(#0b10132b, #00000080) 0 1.4px, #0000 1.9px) 8px 8px / 16px 16px, light-dark(#d3d9da, #131617); box-shadow: inset 0 2px 5px #0b101340, 0 1px var(--shine) }
  .bay ul { display: grid; gap: 11px; align-content: start }
  .bay button { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; height: 100%; min-height: 54px; padding: 8px 13px; text-align: left; border: 1px solid var(--edge); border-radius: 7px; background: linear-gradient(var(--key), var(--key2)); box-shadow: 0 2px 0 var(--edge); font-size: 16px; line-height: 1.35; user-select: none; touch-action: none }
  .bay button[data-left]:not(:disabled) { cursor: grab } .holding, .holding button[data-left]:not(:disabled) { cursor: grabbing }
  .bay button[data-right] { justify-content: flex-start } .holding button[data-right]:hover { box-shadow: 0 0 0 3px var(--own) }
  .bay .held { box-shadow: 0 0 0 3px var(--own) }
  .jack { flex: none; width: 24px; height: 24px; border-radius: 50%; background: radial-gradient(circle, #050607 0 5px, #24292b 5.4px 5.8px, #98a3a7 6.4px 8.8px, #69757a 9.4px 11.4px, #0000 12px) }
  .taken { background: none } svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; overflow: visible } circle { stroke: #14181a; stroke-width: 1.6 }
  .fixes { margin-top: 14px } .fixes li { display: flex; gap: 11px; align-items: baseline; padding: 4px 0 } .fixes i { flex: none; width: 11px; height: 11px; border-radius: 50%; background: #27b566 }
  .send { margin: 16px 0 12px }
  @media (max-width: 640px) { .bay { padding: 10px; gap: 0 40px } .bay button { font-size: 15px; padding: 6px 8px } }
</style>
