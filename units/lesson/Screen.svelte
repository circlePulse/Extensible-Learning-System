<script lang="ts">
  import type { ScreenProps } from "../../engine/app/api.ts";
  import type { RunReport } from "../../engine/types.ts";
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
  const tones: Record<string, string> = { rule: "Rule", warning: "Careful", contrast: "Compare", note: "Note" };
  let code = $state<Record<number, string>>({}), ran = $state<Record<number, { report: RunReport; of: string }>>({}), busy = $state(-1);

  const stale = (i: number) => !!ran[i] && ran[i].of !== (code[i] ?? blocks[i].code);
  async function run(i: number) {
    if (busy >= 0) return;
    busy = i;
    const sent = code[i] ?? blocks[i].code, r = await act<RunReport>("run", { block: i, code: sent });
    if (r) ran[i] = { report: r, of: sent };
    busy = -1;
  }
</script>

<div class="lesson">
  {#each blocks as b, i}
    {#if b.type === "prose"}<Markdown text={b.text} />
    {:else if b.type === "callout"}<div class="slip" data-tone={b.tone}><span class={["tape", { care: b.tone === "warning" }]}>{tones[b.tone]}</span><Markdown text={b.text} /></div>
    {:else if b.type === "diagram"}<div class="diagram"><Fate program={b} ask={() => act("refusal", { block: i })} /><Stepper diagram={b.diagram} code={b.code} {language} /></div>
    {:else if b.type === "program"}<Program block={b} at={i} {language} {act} {live} />
    {:else if b.type === "check"}<div class="check well"><Question question={b.question} standing={unit.view.answered[b.question.id]} onsend={act} again /></div>
    {:else if b.actions.includes("run")}
      <div class="code" data-block={i}>
        <Editor value={code[i] ?? b.code} path={b.path} {language} label="Example code. You can change it." diagnostics={stale(i) ? [] : ran[i]?.report.diagnostics ?? []} onchange={t => { code[i] = t; }} onrun={() => run(i)} />
        <p class="row"><button class="button main" disabled={busy >= 0} onclick={() => run(i)}>{busy === i ? "Running…" : "Run"}</button>
          {#if code[i] !== undefined && code[i] !== b.code}<button class="button" onclick={() => { delete code[i]; delete ran[i]; }}>Reset code</button>{/if}</p>
        {#if ran[i]}<div class={["ran", { stale: stale(i) }]}>{#if stale(i)}<p class="small">You changed the code since this result.</p>{/if}<Report report={ran[i].report} problem={ran[i].report.problem} /></div>{/if}
      </div>
    {:else}<div class="code"><CodeView code={b.code} {language} /></div>{/if}
  {/each}
  {#if !blocks.some(b => b.type === "check") && unit.status !== "done"}<p><button class="button main" onclick={() => act("read")}>Mark as read</button></p>{/if}
</div>

<style>
  .lesson { display: grid; gap: 24px }
  .code :global(.cm-editor) { min-height: 0 } .row { margin-top: 14px } .ran { margin-top: 16px }
  .check { padding: 22px clamp(16px, 3vw, 26px) }
</style>
