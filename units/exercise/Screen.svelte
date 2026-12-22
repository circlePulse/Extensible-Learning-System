<script lang="ts" module>
  export const wide = true; // needs the full width of the page
</script>
<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { ScreenProps } from "../../engine/app/api.ts";
  import Dispute from "../../engine/app/parts/Dispute.svelte";
  import Display from "../../engine/app/parts/Display.svelte";
  import Files, { type Tab } from "../../engine/app/parts/Files.svelte";
  import Hints from "../../engine/app/parts/Hints.svelte";
  import Markdown from "../../engine/app/parts/Markdown.svelte";
  import Question from "../../engine/app/parts/Question.svelte";
  import Report from "../../engine/app/parts/Report.svelte";
  import Solutions from "../../engine/app/parts/Solutions.svelte";
  import Tests from "../../engine/app/parts/Tests.svelte";
  import type { Verdict } from "../../engine/code-task.ts";
  import type { SourceFile } from "../../engine/types.ts";
  let { unit, language, act, saveDraft, reload }: ScreenProps = $props();

  type File = { path: string; content: string };
  const starter = untrack(() => unit.view.files as SourceFile[]), mayAdd = untrack(() => unit.view.learnerMayAddFiles as boolean);
  const editable = starter.filter(f => f.editable).map(({ path, content }) => ({ path, content }));
  let files = $state<File[]>(untrack(() => {
    const draft = unit.draft ?? [];
    return [...editable.map(f => draft.find(d => d.path === f.path) ?? f), ...(mayAdd ? draft.filter(d => !starter.some(s => s.path === d.path)) : [])];
  }));
  let verdict = $state.raw<Verdict>(), judged = $state(""), busy = $state(false), before = $state.raw<File[]>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const tabs = $derived<Tab[]>([
    ...files,
    ...starter.filter(f => !f.editable).map(f => ({ path: f.path, content: f.content, readonly: true, note: "given" })),
    ...(unit.view.tests as SourceFile[]).map(f => ({ path: f.path, content: f.content, readonly: true, note: "tests" })),
  ]);
  const report = $derived(verdict?.tests ?? verdict?.run), problem = $derived(verdict?.tests?.problem ?? verdict?.run?.problem);
  const now = $derived(JSON.stringify(files)), stale = $derived(!!verdict && judged !== now); // a result belongs to the code that was sent
  const changed = $derived(JSON.stringify(files) !== JSON.stringify(editable));

  const flush = () => { if (timer) { clearTimeout(timer); timer = undefined; return saveDraft($state.snapshot(files)); } };
  function later() { clearTimeout(timer); timer = setTimeout(flush, 500); }
  onDestroy(flush);
  function change(path: string, content: string) { files = files.map(f => f.path === path ? { path, content } : f); before = undefined; later(); }
  function add(path: string) {
    if (!/^[A-Za-z0-9_][\w.-]*(\/[A-Za-z0-9_][\w.-]*)*$/.test(path)) return "Use a path such as src/name.";
    if (tabs.some(t => t.path === path)) return "That file is already there.";
    files = [...files, { path, content: "" }]; later();
  }
  function reset() { before = $state.snapshot(files); files = editable.map(f => ({ ...f })); verdict = undefined; clearTimeout(timer); timer = undefined; saveDraft(null); }
  function undo() { files = before!; before = undefined; later(); }
  async function check() {
    if (busy) return;
    busy = true;
    flush();
    const sent = now, r = await act<Verdict>("check", { files: JSON.parse(sent) });
    if (r) { verdict = r; judged = sent; if (r.passed && !unit.view.solutions) await reload(); }
    busy = false;
  }
  async function dispute(note: string) { if (await act("dispute", { files: $state.snapshot(files), note })) await reload(); }
</script>

<div class="two">
  <div class="brief">
    <Markdown text={unit.view.prompt} />
    <Hints total={unit.view.hints.total} opened={unit.view.hints.opened} onopen={async hint => (await act("hint", { hint }))?.text} />
  </div>
  <div class="desk">
    <Files {tabs} {language} diagnostics={stale ? [] : report?.diagnostics ?? []} onchange={change} onrun={check} onadd={mayAdd ? add : undefined} />
    <p class="row"><button class="button main" disabled={busy} onclick={check} data-action="check">{busy ? "Checking…" : "Check my answer"}</button>
      {#if before}<button class="button" onclick={undo}>Put my code back</button>{:else}<button class="button" disabled={!changed} onclick={reset}>Reset code</button>{/if}</p>
    <div class={["results", { stale }]} data-verdict={busy ? "busy" : !verdict ? "none" : verdict.problem ? "problem" : verdict.passed ? "passed" : "failed"}>
      {#if busy || !verdict?.problem}
        <Display verdict={busy ? "busy" : !verdict ? "none" : verdict.passed ? "passed" : "failed"} stale={stale && !busy} title={busy || !verdict ? "" : verdict.passed ? "Correct" : "Not yet"}>
          {#if busy}<p>Compiling and testing your code</p>
          {:else if !verdict}<p>Your code is compiled and tested on this computer. The results appear here. Command and Enter also checks it.</p>
          {:else if stale}<p>You changed the code since this result.</p>{/if}
        </Display>
      {/if}
      {#if verdict}
        <div class="detail">
          {#if problem}<Report {problem} />{/if}
          {#each verdict.differences as d}<p><Markdown inline text={d} /></p>{/each}
          {#if verdict.tests && !problem}<Tests report={verdict.tests} />{/if}
          {#if !problem}<Report report={verdict.run ?? { ...verdict.tests!, state: "build-failed", stdout: "", stderr: "" }} notes={verdict.notes} />{/if}
          {#if !verdict.passed && !verdict.problem && !stale && unit.status !== "done"}<div><Dispute onsend={dispute} /></div>{/if}
        </div>
      {/if}
    </div>
  </div>
</div>
{#if unit.view.followUp?.length && unit.status === "done"}
  <section class="after well"><h2>One more thing</h2>{#each unit.view.followUp as q (q.id)}<Question question={q} standing={unit.view.answered[q.id]} onsend={act} again />{/each}</section>
{/if}
{#if unit.view.solutions}<Solutions solutions={unit.view.solutions} {language} />{/if}

<style>
  .two { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.65fr); gap: 24px 36px; align-items: start } .brief { position: sticky; top: calc(var(--top) + 22px); display: grid; gap: 22px; max-height: calc(100vh - var(--top) - 130px); overflow: auto; scrollbar-width: thin; padding: 2px 4px 6px 2px }
  .row { margin: 14px 0 18px } .detail { display: grid; gap: 16px; margin-top: 16px } .detail :global(ul:empty) { display: none } .stale .detail { opacity: .5 }
  .after { margin-top: 34px; padding: 22px 26px; display: grid; gap: 14px; max-width: 840px }
  @container (max-width: 860px) { .two { grid-template-columns: minmax(0, 1fr) } .brief { position: static; max-height: none } }
</style>
