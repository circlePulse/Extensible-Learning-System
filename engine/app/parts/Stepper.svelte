<script lang="ts">
  import { onDestroy, type Component } from "svelte";
  import CodeView from "./CodeView.svelte";
  import Markdown from "./Markdown.svelte";
  import type { Diagram } from "../../schema.ts";

  // each diagram folder brings its own drawing
  const drawings = import.meta.glob<{ default: Component<{ scenes: any[]; at: number }> }>("../../../diagrams/*/Drawing.svelte", { eager: true });
  let { diagram, code, language, onstep }: { diagram: Pick<Diagram, "kind" | "steps">; code?: string; language: string; onstep?: (step: number) => void } = $props();

  const Drawing = $derived(drawings[`../../../diagrams/${diagram.kind}/Drawing.svelte`].default);
  const scenes = $derived(diagram.steps.map(s => s.scene));
  let box = $state<HTMLElement>();
  let at = $state(0), timer = $state<ReturnType<typeof setInterval>>();
  const step = $derived(diagram.steps[at]), last = $derived(diagram.steps.length - 1);
  const prints = $derived(diagram.steps.some(s => s.output));

  function go(to: number) { at = Math.max(0, Math.min(last, to)); onstep?.(at); if (at === last) stop(); }
  function stop() { clearInterval(timer); timer = undefined; }
  function play() {
    if (timer) return stop();
    if (at === last) go(0);
    timer = setInterval(() => go(at + 1), 2800);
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
<section bind:this={box} class={["stepper", { alone: !code }]} aria-label="Step through the diagram">
  {#if code}<div class="code"><CodeView {code} {language} line={step.line} label="Program" /></div>{/if}
  <div class="drawing"><Drawing {scenes} {at} /></div>
  <div class="controls">
    {#if last > 0}
      <button class="button" disabled={at === 0} onclick={() => { stop(); go(at - 1); }}>Back</button>
      <button class={["button", { main: code }]} onclick={play}>{timer ? "Pause" : at === last ? "Replay" : "Play"}</button>
      <button class="button" disabled={at === last} onclick={() => { stop(); go(at + 1); }}>Next</button>
      <input type="range" min="0" max={last} value={at} aria-label="Step" oninput={e => { stop(); go(+e.currentTarget.value); }} />
      <output>Step {at + 1} of {last + 1}</output>
    {/if}
  </div>
  <div class="lcd say" aria-live="polite">
    {#if step.title}<h3>{step.title}</h3>{/if}
    <Markdown text={step.note} />
  </div>
  {#if prints}<div class="screen out"><span>Program output</span>{step.output ?? ""}</div>{/if}
</section>

<style>
  .stepper { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr); grid-template-rows: auto auto 1fr; gap: 14px 36px; align-items: start }
  .code { grid-column: 1; grid-row: 1 / span 1 } .drawing { grid-column: 2; grid-row: 1 / span 2 }
  .controls { grid-column: 1; grid-row: 2; display: flex; flex-wrap: wrap; gap: 10px; align-items: center }
  .controls:empty { display: none }
  .say { grid-column: 2; grid-row: 3; min-height: 8.5em } .out { grid-column: 1; grid-row: 3; min-height: 72px }
  .alone { grid-template-columns: minmax(0, 1fr); grid-template-rows: none; max-width: 640px }
  .alone > * { grid-column: 1; grid-row: auto } .alone .say { min-height: 6em }
  input { flex: 1 1 70px; height: 44px; accent-color: var(--own); margin: 0 } output { font-size: 15px; white-space: nowrap }
  h3 { font: 500 17px/1.3 var(--fm); margin-bottom: 4px }
  .out span { display: block; color: var(--com); font-size: 13px }
  @media (max-width: 900px) { .stepper { grid-template-columns: minmax(0, 1fr); grid-template-rows: none } .stepper > * { grid-column: 1; grid-row: auto } .say { min-height: 0 } }
</style>
