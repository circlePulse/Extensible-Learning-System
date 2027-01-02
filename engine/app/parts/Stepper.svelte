<script lang="ts">
  import { onDestroy, tick, type Component } from "svelte";
  import CodeView from "./CodeView.svelte";
  import Markdown from "./Markdown.svelte";
  import Output from "./Output.svelte";
  import { still } from "../ropes.svelte.ts";
  import type { Diagram } from "../../schema.ts";

  // Each diagram folder brings its own drawing. One that shows the program itself says so with "export const showsCode = true".
  type Drawing = { default: Component<{ chart?: any; scenes: any[]; at: number; lines: (number | undefined)[]; code?: string; language: string; line?: number; apart?: boolean }>; showsCode?: boolean };
  // What it says in words can move into the panel, below the note, when the panel stands beside the picture: "Beside.svelte" says when it is wanted
  type Words = { default: Component<{ chart?: any; scenes: any[]; code?: string; line?: number }>; wanted(scenes: any[]): boolean };
  const drawings = import.meta.glob<Drawing>("../../../diagrams/*/Drawing.svelte", { eager: true }), besides = import.meta.glob<Words>("../../../diagrams/*/Beside.svelte", { eager: true });
  let { diagram, code, language, onstep }: { diagram: Pick<Diagram, "kind" | "chart" | "steps"> & { waiting?: { line: number; name: string }[][] }; code?: string; language: string; onstep?: (step: number) => void } = $props();

  const { default: Picture, showsCode } = $derived(drawings[`../../../diagrams/${diagram.kind}/Drawing.svelte`]);
  const scenes = $derived(diagram.steps.map(s => s.scene));
  let box = $state<HTMLElement>(), width = $state(0);
  const words = $derived(besides[`../../../diagrams/${diagram.kind}/Beside.svelte`]), Words = $derived(width > 860 && words?.wanted(scenes) ? words.default : undefined);
  let at = $state(0), timer = $state<ReturnType<typeof setTimeout>>();
  const step = $derived(diagram.steps[at]), last = $derived(diagram.steps.length - 1);
  const prints = $derived(Math.max(...diagram.steps.map(s => s.output?.trimEnd().split("\n").length ?? 0))); // the most lines it ever shows

  function go(to: number) { at = Math.max(0, Math.min(last, to)); onstep?.(at); if (at === last) stop(); tick().then(reveal); }
  // In a long program the panel, the header or the bar at the bottom can cover the line that runs. The page then scrolls just far enough to show it.
  // It stays where it is when that would move the picture away from the program, or the buttons away from the pointer.
  function reveal() {
    const find = (what: string) => box?.querySelector(what), row = find(".listing [aria-current]")?.getBoundingClientRect(), desk = find(".desk"), picture = find(".drawing")?.getBoundingClientRect();
    if (!row || !desk || !picture) return;
    const panel = desk.getBoundingClientRect(), beside = (showsCode ? panel : picture).left >= row.right;
    if (!beside && (!showsCode || getComputedStyle(desk).position !== "sticky")) return;
    const note = find(".say > .on")!.getBoundingClientRect(), controls = find(".controls")?.getBoundingClientRect();
    const below = showsCode && beside ? Math.max(row.bottom + 90 - innerHeight, controls ? note.bottom + 10 - controls.top : 0) : row.bottom + 10 - panel.top, above = row.top - 76, by = below > 0 ? below : Math.min(above, 0);
    if (by) scrollBy({ top: by, behavior: still() ? "auto" : "smooth" });
  }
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
<section bind:this={box} bind:clientWidth={width} class={["stepper", { alone: !code || showsCode }]} aria-label={["Step through the diagram", diagram.steps[0].title?.replaceAll("`", "")].filter(Boolean).join(": ")}>
  <div class="side">
    {#if code && !showsCode}<div class="code"><CodeView {code} {language} line={step.line} waiting={diagram.waiting?.[at]} label="Program" /></div>{/if}
    <div class={["desk", { still: last === 0 }]}>
      <div class="top">
      <div class="say">
        <!-- every note is laid out, so the panel is as tall as the longest and nothing moves between steps -->
        {#each diagram.steps as s, i}<div class={{ on: i === at }} aria-live={i === at ? "polite" : undefined}>{#if s.title}<p class="title"><Markdown inline text={s.title} /></p>{/if}<Markdown text={s.note} /></div>{/each}
      </div>
      {#if Words}<div class="words"><Words chart={diagram.chart} {scenes} {code} line={step.line} /></div>{/if}
      </div>
      {#if last > 0}
        <div class="controls">
          <button class="button" disabled={at === 0} onclick={() => { stop(); go(at - 1); }}>Back</button>
          <button class="button play" onclick={play}><svg viewBox="0 0 12 12" aria-hidden="true">{#if timer}<path d="M2.500 1.500h2.500v9H2.500zM7 1.500h2.500v9H7z" />{:else}<path d="M2.500 1v10L10.500 6z" />{/if}</svg>{timer ? "Pause" : at === last ? "Replay" : "Play"}</button>
          <button class={["button", { main: at < last }]} disabled={at === last} onclick={() => { stop(); go(at + 1); }}>Next</button>
          <div class="steps">
            <div aria-hidden="true">{#each diagram.steps as _, i}<i class={{ past: i < at, on: i === at }}></i>{/each}</div>
            <input type="range" min="0" max={last} value={at} aria-label="Step" aria-valuetext="Step {at + 1} of {last + 1}" oninput={e => { stop(); go(+e.currentTarget.value); }} />
          </div>
          <output>{at + 1} of {last + 1}</output>
        </div>
      {/if}
    </div>
    {#if prints}<div class="out"><Output title="Program output" lines={prints}>{step.output ?? ""}</Output></div>{/if}
  </div>
  <div class="drawing"><Picture chart={diagram.chart} {scenes} {at} lines={diagram.steps.map(s => s.line)} {code} {language} line={step.line} apart={!!Words} /></div>
</section>

<style>
  /* The note and the buttons are one panel. It stays in view beside or below the picture, however long the program is. */
  .stepper { display: flex; flex-direction: column; gap: 18px } .side { display: contents }
  .drawing { order: 1; container: drawing / inline-size } .desk { order: 2 } .out { order: 3 }
  .desk { display: grid; gap: 10px; padding: 10px; border-radius: 12px; background: var(--key); box-shadow: 0 0 0 1px var(--line), 0 6px 18px #0b101326 } .desk:not(.still) { position: sticky; z-index: 3; bottom: 80px }
  .controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center } .play { min-width: 96px } .play svg { width: 12px; fill: currentColor }
  .say { display: grid; padding: 6px 8px 4px; font-size: 16px } .say > div { grid-area: 1 / 1; visibility: hidden } .say > .on { visibility: visible; animation: next .2s var(--out) } @keyframes next { from { opacity: .4; translate: 0 5px } }
  @container (min-width: 861px) {
    .stepper:not(.alone) {
      display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr); gap: 32px;
      .side { display: flex; flex-direction: column; gap: 18px } .drawing { align-self: start; position: sticky; top: calc(var(--top) + 18px) }
      .controls { flex-wrap: nowrap } .button { padding: 0 13px }
    }
    /* a picture that shows the program itself, or has none, takes the wide side, and the panel never lies on top of it */
    .stepper.alone {
      display: grid; grid-template-columns: minmax(0, 2.1fr) minmax(276px, 1fr); gap: 20px;
      .side { order: 2; display: flex; flex-direction: column; gap: 18px }
      /* the panel is as tall as the picture. When the page scrolls, the note keeps to its top and the buttons stay where they are. */
      .desk { position: static; flex: 1; grid-template-rows: 1fr auto } .top { align-self: start; position: sticky; top: calc(var(--top) + 32px) } .words { padding: 2px 8px 8px; border-top: 1px solid var(--line) }
      .controls { position: sticky; bottom: 80px; margin: -10px; padding: 10px; border-radius: 12px; background: var(--key) } .button { flex: 1 1 auto; padding: 0 13px } .steps { flex-basis: 150px }
    }
  }
  /* on a phone the panel would cover most of the picture, so it stays in its place under it */
  @container (max-width: 520px) { .desk:not(.still) { position: static } }
  @media (max-height: 600px) { .desk:not(.still), .stepper .drawing, .stepper .controls { position: static } }
  /* the steps as a row of pads, with an ordinary slider on top to take the mouse and the keys */
  .steps { position: relative; flex: 1 1 60px; height: 44px } .steps > div { display: flex; gap: 4px; height: 100%; align-items: center }
  .steps i { flex: 1; max-width: 46px; height: 18px; border-radius: 5px; background: var(--pn2); box-shadow: inset 0 1px 3px #0b101340, inset 0 0 0 1px #0b10131f; transition: background .2s, height .2s var(--snap) } .steps .past { background: light-dark(#ffb592, #8c4526) } .steps .on { height: 28px; background: var(--own); box-shadow: inset 0 1px #fff9, 0 0 12px #ff5f1f66 }
  input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer } .steps:has(:focus-visible) { outline: 3px solid var(--foc); outline-offset: 2px; border-radius: 6px }
  output { font: 500 13px/1 var(--fm); font-stretch: 85%; color: var(--mut); white-space: nowrap }
  .title { font: 640 17px/1.4 var(--f); font-stretch: 108%; margin-bottom: 3px }
</style>
