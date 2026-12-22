<script lang="ts">
  import { onDestroy, type Component } from "svelte";
  import CodeView from "./CodeView.svelte";
  import Markdown from "./Markdown.svelte";
  import type { Diagram } from "../../schema.ts";

  // Each diagram folder brings its own drawing. One that shows the program itself says so with "export const showsCode = true".
  type Drawing = { default: Component<{ chart?: any; scenes: any[]; at: number; code?: string; language: string; line?: number }>; showsCode?: boolean };
  const drawings = import.meta.glob<Drawing>("../../../diagrams/*/Drawing.svelte", { eager: true });
  let { diagram, code, language, onstep }: { diagram: Pick<Diagram, "kind" | "chart" | "steps">; code?: string; language: string; onstep?: (step: number) => void } = $props();

  const { default: Picture, showsCode } = $derived(drawings[`../../../diagrams/${diagram.kind}/Drawing.svelte`]);
  const scenes = $derived(diagram.steps.map(s => s.scene));
  let box = $state<HTMLElement>();
  let at = $state(0), timer = $state<ReturnType<typeof setTimeout>>();
  const step = $derived(diagram.steps[at]), last = $derived(diagram.steps.length - 1);
  const prints = $derived(diagram.steps.some(s => s.output));

  function go(to: number) { at = Math.max(0, Math.min(last, to)); onstep?.(at); if (at === last) stop(); }
  function stop() { clearTimeout(timer); timer = undefined; }
  // stays on a step for as long as its note takes to read
  function wait() { timer = setTimeout(() => { go(at + 1); if (timer) wait(); }, 1500 + diagram.steps[at].note.split(/\s+/).length * 230); }
  function play() {
    if (timer) return stop();
    go(at === last ? 0 : at + 1);
    if (at < last) wait();
  }
  onDestroy(stop);
  function keys(e: KeyboardEvent) {
    if (!["ArrowRight", "ArrowLeft"].includes(e.key) || e.altKey || e.ctrlKey || e.metaKey || (e.target as HTMLElement).closest("input, textarea, select, [contenteditable=true], .cm-editor")) return;
    // the keys belong to the diagram that has the focus, or else to the only one on the page
    if (!box?.contains(document.activeElement) && document.querySelectorAll(".stepper").length > 1) return;
    e.preventDefault(); stop(); go(at + (e.key === "ArrowRight" ? 1 : -1));
  }
</script>

<svelte:window onkeydown={keys} />
<section bind:this={box} class={["stepper", { alone: !code || showsCode }]} aria-label="Step through the diagram">
  {#if code && !showsCode}<div class="code"><CodeView {code} {language} line={step.line} label="Program" /></div>{/if}
  <div class="drawing"><Picture chart={diagram.chart} {scenes} {at} {code} {language} line={step.line} /></div>
  <div class="controls">
    {#if last > 0}
      <button class="button" disabled={at === 0} onclick={() => { stop(); go(at - 1); }}>Back</button>
      <button class="button play" onclick={play}><svg viewBox="0 0 12 12" aria-hidden="true">{#if timer}<path d="M2.500 1.500h2.500v9H2.500zM7 1.500h2.500v9H7z" />{:else}<path d="M2.500 1v10L10.500 6z" />{/if}</svg>{timer ? "Pause" : at === last ? "Replay" : "Play"}</button>
      <button class={["button", { main: at < last }]} disabled={at === last} onclick={() => { stop(); go(at + 1); }}>Next</button>
      <div class="steps">
        <div aria-hidden="true">{#each diagram.steps as _, i}<i class={{ past: i < at, on: i === at }}></i>{/each}</div>
        <input type="range" min="0" max={last} value={at} aria-label="Step" aria-valuetext="Step {at + 1} of {last + 1}" oninput={e => { stop(); go(+e.currentTarget.value); }} />
      </div>
      <output>{at + 1} of {last + 1}</output>
    {/if}
  </div>
  <div class="lcd say">
    <!-- every note is laid out, so the display is as tall as the longest and nothing moves between steps -->
    {#each diagram.steps as s, i}<div class={{ on: i === at }} aria-live={i === at ? "polite" : undefined}>{#if s.title}<p class="title">{s.title}</p>{/if}<Markdown text={s.note} /></div>{/each}
  </div>
  {#if prints}<div class="screen out"><span>Program output</span>{step.output ?? ""}</div>{/if}
</section>

<style>
  .stepper { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr); grid-template-rows: auto auto 1fr; gap: 18px 32px; align-items: start }
  .code { grid-column: 1; grid-row: 1 / span 1 } .drawing { grid-column: 2; grid-row: 1 / span 2 }
  .controls { grid-column: 1; grid-row: 2; display: flex; flex-wrap: wrap; gap: 10px; align-items: center }
  .controls:empty { display: none } .play { min-width: 104px } .play svg { width: 12px; fill: currentColor }
  .say { grid-column: 2; grid-row: 3; display: grid } .say > div { grid-area: 1 / 1; visibility: hidden } .say > .on { visibility: visible; animation: tune .32s steps(5) } @keyframes tune { from { opacity: 0 } }
  .out { grid-column: 1; grid-row: 3; min-height: 76px }
  .alone { grid-template-columns: minmax(0, 1fr); grid-template-rows: none; max-width: 760px }
  .alone > * { grid-column: 1; grid-row: auto }
  /* the steps as a row of pads, with an ordinary slider on top to take the mouse and the keys */
  .steps { position: relative; flex: 1 1 60px; height: 44px } .steps > div { display: flex; gap: 4px; height: 100%; align-items: center }
  .steps i { flex: 1; max-width: 46px; height: 18px; border-radius: 5px; background: var(--pn2); box-shadow: inset 0 1px 3px #0b101340, inset 0 0 0 1px #0b10131f; transition: background .2s, height .2s var(--snap) } .steps .past { background: light-dark(#ffb592, #8c4526) } .steps .on { height: 28px; background: var(--own); box-shadow: inset 0 1px #fff9, 0 0 12px #ff5f1f66 }
  input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer } .steps:has(:focus-visible) { outline: 3px solid var(--foc); outline-offset: 2px; border-radius: 6px }
  output { font: 500 13px/1 var(--fm); font-stretch: 85%; color: var(--mut); white-space: nowrap }
  .title { font: 640 16px/1.4 var(--f); font-stretch: 108%; margin-bottom: 3px }
  .out span { display: block; color: var(--com); font-size: 13px }
  /* in one column the buttons stay in view, so a step can be watched while it happens */
  @container (max-width: 760px) {
    .stepper { display: flex; flex-direction: column; align-items: stretch } .controls { order: 1; position: sticky; z-index: 3; bottom: 80px; padding: 10px 12px; border-radius: 10px; background: var(--key); box-shadow: 0 0 0 1px var(--line), 0 8px 22px #0b101330 } .out { order: 2 }
  }
</style>
