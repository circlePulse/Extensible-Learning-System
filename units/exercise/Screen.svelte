<script lang="ts" module>
  export const wide = true; // needs the full width of the page
</script>
<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { ScreenProps } from "../../engine/app/api.ts";
  import Brief from "../../engine/app/parts/Brief.svelte";
  import Broken from "../../engine/app/parts/Broken.svelte";
  import Compare from "../../engine/app/parts/Compare.svelte";
  import Dispute from "../../engine/app/parts/Dispute.svelte";
  import Display from "../../engine/app/parts/Display.svelte";
  import Files, { type Tab } from "../../engine/app/parts/Files.svelte";
  import Help from "../../engine/app/parts/Help.svelte";
  import Hints from "../../engine/app/parts/Hints.svelte";
  import Markdown from "../../engine/app/parts/Markdown.svelte";
  import Question from "../../engine/app/parts/Question.svelte";
  import Report from "../../engine/app/parts/Report.svelte";
  import Score from "../../engine/app/parts/Score.svelte";
  import Solutions from "../../engine/app/parts/Solutions.svelte";
  import Tests from "../../engine/app/parts/Tests.svelte";
  import Versions from "../../engine/app/parts/Versions.svelte";
  import Watched from "../../engine/app/parts/Watched.svelte";
  import { toolNames, toolsBusy, toolsSay } from "../../engine/app/tools.ts";
  import type { Help as Answer, Tool } from "../../engine/assist.ts";
  import { problemOf, unfit, type Verdict } from "../../engine/code-task.ts";
  import type { SourceFile } from "../../engine/types.ts";
  let { unit, language, act, saveDraft, reload }: ScreenProps = $props();

  type File = { path: string; content: string };
  const starter = untrack(() => unit.view.files as SourceFile[]), mayAdd = untrack(() => unit.view.learnerMayAddFiles as boolean);
  const editable = starter.filter(f => f.editable).map(({ path, content }) => ({ path, content }));
  let files = $state<File[]>(untrack(() => {
    const draft = unit.draft ?? [];
    return [...editable.map(f => draft.find(d => d.path === f.path) ?? f), ...(mayAdd ? draft.filter(d => !starter.some(s => s.path === d.path)) : [])];
  }));
  let verdict = $state.raw<Verdict>(), help = $state.raw<Answer>(), judged = $state(""), busy = $state<"" | "check" | Tool>(""), before = $state.raw<File[]>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const tabs = $derived<Tab[]>([
    ...files,
    ...starter.filter(f => !f.editable).map(f => ({ path: f.path, content: f.content, readonly: true, note: "given" })),
    ...(unit.view.tests as SourceFile[]).map(f => ({ path: f.path, content: f.content, readonly: true, note: "tests" })),
  ]);
  const problem = $derived(verdict && problemOf(verdict));
  const diagnostics = $derived(verdict ? [...(verdict.tests ?? verdict.run)?.diagnostics ?? [], ...verdict.own?.diagnostics ?? [], ...verdict.watched?.diagnostics ?? [], ...verdict.watched?.findings ?? [], ...verdict.style?.advice ?? []] : help?.tool === "test" ? help.tests.diagnostics : help?.tool === "style" ? [...help.style.diagnostics, ...help.style.advice] : help?.tool === "watch" ? [...help.watch.diagnostics, ...help.watch.findings] : help?.tool === "expand" ? help.expand.diagnostics : []);
  const unstyled = $derived(!!verdict?.style && !verdict.passed && !verdict.problem); // it works, and only the style is missing
  const now = $derived(JSON.stringify(files)), stale = $derived(!!(verdict || help) && judged !== now); // a result belongs to the code that was sent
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
  function reset() { before = $state.snapshot(files); files = editable.map(f => ({ ...f })); verdict = undefined; help = undefined; clearTimeout(timer); timer = undefined; saveDraft(null); }
  function undo() { files = before!; before = undefined; later(); }
  async function check() {
    if (busy) return;
    busy = "check";
    flush();
    const sent = now, r = await act<Verdict>("check", { files: JSON.parse(sent) });
    if (r) { verdict = r; help = undefined; judged = sent; if (r.passed && !unit.view.solutions) await reload(); }
    busy = "";
  }
  async function use(tool: Tool) {
    if (busy) return;
    busy = tool;
    flush();
    const sent = now, r = await act<Answer>("assist", { files: JSON.parse(sent), tool });
    if (r) {
      judged = sent;
      if (r.tool === "format" && r.format.files.length && now === sent) { for (const f of r.format.files) change(f.path, f.content); judged = now; }
      help = r; verdict = undefined;
    }
    busy = "";
  }
  async function dispute(note: string) { if (await act("dispute", { files: $state.snapshot(files), note })) await reload(); }
</script>

{#snippet tests()}{#if verdict?.tests && !problem}<Tests report={verdict.tests} />{/if}{/snippet}
<div class="two">
  <Brief>
    <Markdown text={unit.view.prompt} />
    <Hints total={unit.view.hints.total} opened={unit.view.hints.opened} onopen={async hint => (await act("hint", { hint }))?.text} />
  </Brief>
  <div class="desk">
    <Files {tabs} {language} diagnostics={stale ? [] : diagnostics} onchange={change} onrun={check} onadd={mayAdd ? add : undefined} />
    <p class="row"><button class="button main" disabled={!!busy} onclick={check} data-action="check">{busy === "check" ? "Checking…" : "Check my answer"}</button>
      {#each unit.view.tools as Tool[] as t}<button class="button" disabled={!!busy} onclick={() => use(t)} data-action={t}>{busy === t ? toolsBusy[t] : toolNames[t]}</button>{/each}
      {#if before}<button class="button" onclick={undo}>Put my code back</button>{:else}<button class="button" disabled={!changed} onclick={reset}>Reset code</button>{/if}</p>
    <div class={["results", { stale }]} data-verdict={busy ? "busy" : help ? "helped" : !verdict ? "none" : verdict.problem ? "problem" : verdict.passed ? "passed" : "failed"}>
      {#if busy || (!verdict?.problem && (!help || stale))}
        <Display verdict={busy ? "busy" : help ? "old" : !verdict ? "none" : verdict.passed ? "passed" : "failed"} stale={stale && !busy} title={busy || !verdict ? "" : verdict.passed ? "Correct" : "Not yet"}>
          {#if busy}<p>{busy === "check" ? unit.view.watched ? "Testing your code, and then watching every step of it" : "Compiling and testing your code" : toolsSay[busy as Tool]}</p>
          {:else if !verdict && !help}<p>Your code is compiled and tested on this computer. The results appear here. Command and Enter also checks it.</p>
          {:else if stale}<p>You changed the code since this result.</p>
          {:else if unstyled}<p>It works. Only the style is not there yet.</p>{/if}
          {#if !busy && verdict?.tests}<Score report={verdict.tests} />{/if}
        </Display>
      {/if}
      {#if verdict}
        <div class="detail">
          {#if problem}<Report {problem} />{/if}
          {#if verdict.apart}<div><Compare apart={verdict.apart} printed={verdict.run!.stdout} /></div>{:else}{#each verdict.differences as d}<p><Markdown inline text={d} /></p>{/each}{/if}
          {#if verdict.own && !problem}<Versions own={verdict.own} path={unit.view.ownTests.path} />{/if}
          {#if verdict.watched && !problem}<div><Watched report={verdict.watched} judged /></div>{/if}
          {#if !unstyled}{@render tests()}{/if}
          {#if verdict.style?.untidy.length}<p>Not formatted yet: {verdict.style.untidy.join(", ")}. The button Format does it for you.</p>{/if}
          {#each verdict.style?.skipped ?? [] as s (s.path)}<p>{s.path} tells the formatter to leave some of it alone. Take out <code>{s.by}</code>, and then press Format.</p>{/each}
          {#if verdict.style?.unjudged}<p>The style was not judged, because the tools on this computer want something else than when the course was made.</p>{/if}
          {#if !problem}<Report report={verdict.run ?? { diagnostics: (verdict.tests ?? verdict.own)!.diagnostics }} ran={!!verdict.run} apart={unfit(verdict)} advice={verdict.style?.advice} warn={verdict.own?.state === "no-tests"} mark={verdict.apart?.line} />{/if}
          {#if unstyled}{@render tests()}{/if}
          {#if !verdict.passed && !verdict.problem && !stale && unit.status !== "done"}<div><Dispute onsend={dispute} /></div>{/if}
        </div>
      {:else if help}<section class="detail" aria-label="Result"><h2 class="result-name">{toolNames[help.tool]}</h2><Help {help} {language} /></section>{/if}
    </div>
  </div>
</div>
{#if unit.view.followUp?.length && unit.status === "done"}
  <section class="after well"><h2>One more thing</h2>{#each unit.view.followUp as q (q.id)}<Question question={q} standing={unit.view.answered[q.id]} onsend={act} again />{/each}</section>
{/if}
{#if unit.view.versions}<Broken versions={unit.view.versions} given={!editable.some(f => !f.path.startsWith("tests/"))} {language} />{/if}
{#if unit.view.solutions}<Solutions solutions={unit.view.solutions} {language} />{/if}

<style>
  .two { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.65fr); gap: 24px 36px; align-items: start }
  .row { margin: 14px 0 18px } .detail { display: grid; gap: 16px; margin-top: 16px } .detail h2 { margin-bottom: -4px } .detail :global(ul:empty) { display: none } .stale .detail { opacity: .5 }
  .after { margin-top: 34px; padding: 22px 26px; display: grid; gap: 14px; max-width: 840px }
  @container (max-width: 860px) { .two { grid-template-columns: minmax(0, 1fr) } }
</style>
