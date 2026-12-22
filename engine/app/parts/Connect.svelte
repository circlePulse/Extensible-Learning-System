<script lang="ts">
  import { onMount } from "svelte";
  import type { Answer, Grade, QuestionView } from "../../questions.ts";
  import Markdown from "./Markdown.svelte";
  let { question, shown, busy, onanswer }: { question: Extract<QuestionView, { kind: "connect" }>; shown?: { answer: Answer; grade: Grade }; busy: boolean; onanswer: (pairs: [number, number][]) => void } = $props();

  let pairs = $state<[number, number][]>([]);
  let held = $state<number>(); // the left item whose cable is in the learner's hand
  let hand = $state<[number, number]>();
  let stage = $state<HTMLDivElement>()!;
  let size = $state(0); // changes when the layout does, so the cables are measured again

  const all = $derived(shown ? shown.answer.pairs ?? [] : pairs);
  const right = (l: number, r: number) => !!shown?.grade.pairs?.some(p => p[0] === l && p[1] === r);
  onMount(() => { const o = new ResizeObserver(() => { size++; }); o.observe(stage); document.fonts.ready.then(() => { size++; }); return () => o.disconnect(); });

  function jack(side: string, at: number): [number, number] {
    const s = stage.getBoundingClientRect(), r = stage.querySelector(`[data-${side}="${at}"] .jack`)!.getBoundingClientRect();
    return [r.left + r.width / 2 - s.left, r.top + r.height / 2 - s.top];
  }
  const cable = ([x1, y1]: [number, number], [x2, y2]: [number, number]) => { const d = Math.max(20, (x2 - x1) * .45); return `M${x1} ${y1}C${x1 + d} ${y1 + 26},${x2 - d} ${y2 + 26},${x2} ${y2}`; };
  const drawn = $derived.by(() => {
    if (!size || !stage) return [];
    return all.map(([l, r]) => ({ key: l, d: cable(jack("left", l), jack("right", r)), ends: [jack("left", l), jack("right", r)], state: shown ? right(l, r) ? "right" : "wrong" : "" }));
  });
  const loose = $derived(held !== undefined && hand && stage ? cable(jack("left", held), hand) : undefined);

  function take(l: number) { pairs = pairs.filter(p => p[0] !== l); held = held === l ? undefined : l; hand = undefined; }
  function plug(r: number) { if (held === undefined) return; pairs = [...pairs, [held, r]]; held = undefined; hand = undefined; }
  function move(e: PointerEvent) { if (held === undefined) return; const s = stage.getBoundingClientRect(); hand = [e.clientX - s.left, e.clientY - s.top]; }
  const text = (side: "left" | "right", at: number) => question[side].find(i => i.at === at)!.text;
</script>

<p class="small">{shown ? "" : held === undefined ? "Press an item on the left, then its match on the right." : "Now press its match on the right."}</p>
<div class="bay" bind:this={stage} onpointermove={move} role="presentation">
  <ul>
    {#each question.left as i (i.at)}
      <li><button data-left={i.at} data-text={i.text} class={{ held: held === i.at }} aria-pressed={held === i.at} disabled={!!shown || busy} onclick={() => take(i.at)}><span><Markdown inline text={i.text} /></span><i class="jack"></i></button></li>
    {/each}
  </ul>
  <ul>
    {#each question.right as i (i.at)}
      <li><button data-right={i.at} data-text={i.text} disabled={!!shown || busy || held === undefined} onclick={() => plug(i.at)}><i class="jack"></i><span><Markdown inline text={i.text} /></span></button></li>
    {/each}
  </ul>
  <svg aria-hidden="true">
    {#each drawn as c (c.key)}
      <g class={c.state}><path class="edge" d={c.d} /><path class="core" d={c.d} />{#each c.ends as [x, y]}<circle cx={x} cy={y} r="6" />{/each}</g>
    {/each}
    {#if loose}<g><path class="edge" d={loose} /><path class="core" d={loose} /></g>{/if}
  </svg>
</div>
<ul class="hidden">{#each all as [l, r]}<li>{text("left", l)} is connected to {text("right", r)}</li>{/each}</ul>
{#if shown && !shown.grade.correct}
  <ul class="fixes">{#each shown.grade.pairs?.filter(([l, r]) => !all.some(p => p[0] === l && p[1] === r)) ?? [] as [l, r]}<li><Markdown inline text={text("left", l)} /> goes to: <Markdown inline text={text("right", r)} /></li>{/each}</ul>
{/if}
{#if !shown}<p class="send"><button class="button" disabled={pairs.length < question.left.length || busy} onclick={() => onanswer(pairs)}>Check answer</button></p>{/if}

<style>
  .bay { position: relative; display: grid; grid-template-columns: 1fr 1fr; gap: 0 clamp(48px, 14%, 130px); padding: 16px; background: #d3d7cf; border-radius: 7px; box-shadow: inset 0 2px 4px #7f857f88, 0 1px #fff }
  .bay ul { display: grid; gap: 10px; align-content: start }
  .bay button { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; min-height: 52px; padding: 8px 12px; text-align: left; border: 1px solid #a4aaa2; border-radius: 5px; background: #f1f2ec; box-shadow: 0 2px 0 #979d95; font-size: 16px; line-height: 1.35 }
  .bay button[data-right] { justify-content: flex-start }
  .bay button:disabled { cursor: default }
  .bay .held { background: #fff; box-shadow: 0 0 0 2px var(--ink) }
  .jack { flex: none; width: 17px; height: 17px; border: 4px solid #8b918a; border-radius: 50%; background: #191c1a }
  svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; overflow: visible }
  path { fill: none; stroke-linecap: round }
  .edge { stroke: #23282a; stroke-width: 9 } .core { stroke: #6d7780; stroke-width: 6 } circle { fill: #6d7780; stroke: #191c1a; stroke-width: 1.5 }
  .right .core { stroke: #2c9a55 } .right circle { fill: #2c9a55 } .wrong .core { stroke: #d0402a; stroke-dasharray: 10 8 } .wrong circle { fill: #d0402a }
  .fixes { margin-top: 12px } .fixes li { padding: 3px 0 3px 14px; border-left: 3px solid var(--ok) }
  .send { margin: 14px 0 12px }
  @media (max-width: 640px) { .bay { padding: 10px; gap: 0 40px } .bay button { font-size: 15px; padding: 6px 8px } }
</style>
