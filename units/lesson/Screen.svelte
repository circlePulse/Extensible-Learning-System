<script lang="ts">
  import type { ScreenProps } from "../../engine/app/api.ts";
  import Editor from "../../engine/app/parts/Editor.svelte";
  import CodeView from "../../engine/app/parts/CodeView.svelte";
  import Fate from "../../engine/app/parts/Fate.svelte";
  import Markdown from "../../engine/app/parts/Markdown.svelte";
  import Question from "../../engine/app/parts/Question.svelte";
  import Report from "../../engine/app/parts/Report.svelte";
  import Stepper from "../../engine/app/parts/Stepper.svelte";
  import Program from "./Program.svelte";
  let { unit, language, act, live }: ScreenProps = $props();
  const blocks = $derived(unit.view.blocks as any[]);
  let code = $state<Record<number, string>>({}), ran = $state<Record<number, any>>({}), busy = $state(-1);

  async function run(i: number) {
    if (busy >= 0) return;
    busy = i;
    const r = await act("run", { block: i, code: code[i] ?? blocks[i].code });
    if (r) ran[i] = r;
    busy = -1;
  }
</script>

<div class="lesson">
  {#each blocks as b, i}
    {#if b.type === "prose"}<Markdown text={b.text} />
    {:else if b.type === "callout"}<div class={["callout", b.tone, { lcd: b.tone === "rule" }]}><Markdown text={b.text} /></div>
    {:else if b.type === "diagram"}<div class="diagram"><Fate program={b} ask={() => act("refusal", { block: i })} /><Stepper diagram={b.diagram} code={b.code} {language} /></div>
    {:else if b.type === "program"}<Program block={b} at={i} {language} {act} {live} />
    {:else if b.type === "check"}<div class="check well"><Question question={b.question} standing={unit.view.answered[b.question.id]} onsend={act} again /></div>
    {:else if b.actions.includes("run")}
      <div class="code" data-block={i}>
        <Editor value={code[i] ?? b.code} path={b.path} {language} label="Example code. You can change it." diagnostics={ran[i]?.report.diagnostics ?? []} onchange={t => { code[i] = t; if (ran[i]) ran[i] = { ...ran[i], report: { ...ran[i].report, diagnostics: [] }, notes: [] }; }} onrun={() => run(i)} />
        <p class="row"><button class="button main" disabled={busy >= 0} onclick={() => run(i)}>{busy === i ? "Running…" : "Run"}</button>
          {#if code[i] !== undefined && code[i] !== b.code}<button class="button" onclick={() => { delete code[i]; delete ran[i]; }}>Reset code</button>{/if}</p>
        {#if ran[i]}<div class="ran"><Report report={ran[i].report} notes={ran[i].notes} problem={ran[i].report.problem} /></div>{/if}
      </div>
    {:else}<div class="code"><CodeView code={b.code} {language} /></div>{/if}
  {/each}
  {#if !blocks.some(b => b.type === "check") && unit.status !== "done"}<p><button class="button main" onclick={() => act("read")}>Mark as read</button></p>{/if}
</div>

<style>
  .lesson { display: grid; gap: 24px }
  .code :global(.cm-editor) { min-height: 0 } .row { margin-top: 14px } .ran { margin-top: 16px }
  .callout:not(.lcd) { padding: 15px 20px; border-radius: 8px } .callout.warning { background: light-dark(#ffe3d6, #43231a); box-shadow: inset 0 0 0 1px light-dark(#b9240f40, #ff8a7240) } .callout.contrast, .callout.note { background: light-dark(#dfeafc, #1b2b44); box-shadow: inset 0 0 0 1px light-dark(#1c62d638, #62a0ff40) } .callout:not(.lcd) :global(code) { background: light-dark(#0b101312, #ffffff1a) !important } .callout.lcd { font-weight: 500 }
  .check { padding: 22px clamp(16px, 3vw, 26px) }
</style>
