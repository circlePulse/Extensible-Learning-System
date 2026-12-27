<script lang="ts" module>
  export const wide = true; // needs the full width of the page
</script>
<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { ScreenProps } from "../../engine/app/api.ts";
  import { join, split } from "../../engine/app/arguments.ts";
  import { LiveRun } from "../../engine/app/live.svelte.ts";
  import Arguments from "../../engine/app/parts/Arguments.svelte";
  import Brief from "../../engine/app/parts/Brief.svelte";
  import Broken from "../../engine/app/parts/Broken.svelte";
  import Console from "../../engine/app/parts/Console.svelte";
  import Dispute from "../../engine/app/parts/Dispute.svelte";
  import Display from "../../engine/app/parts/Display.svelte";
  import Files, { type Tab } from "../../engine/app/parts/Files.svelte";
  import Help from "../../engine/app/parts/Help.svelte";
  import Hints from "../../engine/app/parts/Hints.svelte";
  import Markdown from "../../engine/app/parts/Markdown.svelte";
  import Report from "../../engine/app/parts/Report.svelte";
  import Score from "../../engine/app/parts/Score.svelte";
  import RunButton from "../../engine/app/parts/RunButton.svelte";
  import Solutions from "../../engine/app/parts/Solutions.svelte";
  import Tests from "../../engine/app/parts/Tests.svelte";
  import Versions from "../../engine/app/parts/Versions.svelte";
  import { toolNames, toolsBusy, toolsSay } from "../../engine/app/tools.ts";
  import type { Help as Answer, Tool } from "../../engine/assist.ts";
  import { problemOf, unfit, type Verdict } from "../../engine/code-task.ts";
  let { unit, language, act, live, reload }: ScreenProps = $props();

  type File = { path: string; content: string; disk?: string; theirs?: string }; // disk: what the folder held when last seen
  const seen = (files: { path: string; content: string }[]): File[] => files.map(f => ({ ...f, disk: f.content }));
  let files = $state.raw<File[]>(untrack(() => seen(unit.view.files)));
  let verdict = $state.raw<Verdict & { milestones: Record<string, boolean> }>(), checked = $state(""), judged = $state(""), busy = $state<"" | "check" | "run" | Tool>(""), ran = $state(false), help = $state.raw<Answer>();
  let args = $state(untrack(() => join(unit.view.run?.args ?? [])));
  const program = new LiveRun(untrack(() => live));
  onDestroy(() => program.stop());
  let timer: ReturnType<typeof setTimeout> | undefined;

  const milestones = $derived(unit.view.milestones as any[]);
  let latest = $state.raw<Record<string, boolean>>({}); // results newer than the page
  const done = (id: string) => latest[id] ?? unit.view.reached.includes(id);
  const current = $derived(milestones.find(m => !done(m.id)) ?? milestones.at(-1));
  let chosen = $state<string>();
  const milestone = $derived(milestones.find(m => m.id === chosen) ?? current);
  const tabs = $derived<Tab[]>([
    ...files.map(f => ({ path: f.path, content: f.content, readonly: unit.view.readOnly.includes(f.path), note: unit.view.readOnly.includes(f.path) ? "given" : f.theirs !== undefined ? "changed elsewhere" : undefined })),
    ...milestone.tests.map((t: any) => ({ path: t.path, content: t.content, readonly: true, note: "tests" })),
  ]);
  const now = $derived(JSON.stringify(files.map(f => [f.path, f.content]))), stale = $derived((!!verdict || !!help || (ran && !program.busy)) && judged !== now); // a result belongs to the code that was sent
  const clash = $derived(files.find(f => f.theirs !== undefined));

  async function save() {
    clearTimeout(timer); timer = undefined;
    let ok = true;
    for (const f of files.filter(f => f.content !== f.disk && f.theirs === undefined)) {
      const r = await act("save", { path: f.path, content: f.content, was: f.disk });
      if (r?.saved) files = files.map(x => x.path === f.path ? { ...x, disk: f.content } : x);
      if (!r) ok = false; // the page says why
      if (r?.conflict !== undefined) files = files.map(x => x.path === f.path ? { ...x, theirs: r.conflict } : x);
    }
    return ok && !files.some(f => f.theirs !== undefined);
  }
  onDestroy(() => { if (timer) save(); });
  function change(path: string, content: string) { files = files.map(f => f.path === path ? { ...f, content } : f); clearTimeout(timer); timer = setTimeout(save, 500); }
  function settle(f: File, mine: boolean) { files = files.map(x => x.path === f.path ? { path: x.path, content: mine ? x.content : f.theirs!, disk: f.theirs } : x); if (mine) save(); }
  function add(path: string) {
    if (!/^[A-Za-z0-9_][\w.-]*(\/[A-Za-z0-9_][\w.-]*)*$/.test(path)) return "Use a path such as src/name.";
    if (tabs.some(t => t.path === path)) return "That file is already there.";
    files = [...files, { path, content: "" }]; save();
  }
  // The folder may have been edited in another program while this window was in the background.
  async function look() {
    if (!unit.view.begun || busy || timer) return;
    await reload();
    files = [...seen(unit.view.files).map(f => { const mine = files.find(x => x.path === f.path); return mine && mine.content !== mine.disk && f.content !== mine.disk ? { ...mine, theirs: f.content } : mine && mine.content !== mine.disk ? mine : f; })];
  }
  async function begin() { if (await act("begin")) { await reload(); files = seen(unit.view.files); } }
  async function check() {
    if (busy) return;
    busy = "check";
    if (!await save()) { busy = ""; return; }
    const id = milestone.id, sent = now, r = await act("check", { milestone: id });
    if (r) { ran = false; help = undefined; verdict = r; judged = sent; checked = id; if (!r.problem) latest = { ...latest, ...r.milestones }; if (r.passed) chosen = undefined; if (unit.status === "done" && !unit.view.solutions) await reload(); }
    busy = "";
  }
  async function run() {
    const given = split(args);
    if (busy || !given) return;
    busy = "run";
    if (await save()) { verdict = undefined; help = undefined; ran = true; judged = now; await program.run("run", { args: given }); }
    busy = "";
  }
  async function use(tool: Tool) {
    if (busy) return;
    busy = tool;
    if (!await save()) { busy = ""; return; }
    const sent = now, r = await act<Answer>("assist", { tool });
    if (r) {
      judged = sent;
      if (r.tool === "format" && r.format.files.length && now === sent) { for (const f of r.format.files) change(f.path, f.content); judged = now; }
      ran = false; verdict = undefined; help = r;
    }
    busy = "";
  }
  async function dispute(note: string) { if (await act("dispute", { milestone: checked, note })) await reload(); }
  const problem = $derived(verdict && problemOf(verdict));
  const diagnostics = $derived(verdict ? [...verdict.tests?.diagnostics ?? [], ...verdict.own?.diagnostics ?? []] : ran ? program.report?.diagnostics ?? [] : help?.tool === "test" ? help.tests.diagnostics : help?.tool === "style" ? [...help.style.diagnostics, ...help.style.advice] : help?.tool === "watch" ? [...help.watch.diagnostics, ...help.watch.findings] : help?.tool === "expand" ? help.expand.diagnostics : []);
</script>

<svelte:window onfocus={look} />
{#if unit.view.intro}<div class="intro"><Markdown text={unit.view.intro} /></div>{/if}
<ol class="milestones" aria-label="Milestones">
  {#each milestones as m, i}
    <li class={{ done: done(m.id) }}><button aria-pressed={m === milestone} data-milestone={m.id} data-done={done(m.id)} onclick={() => { chosen = m.id; }}><i>{done(m.id) ? "✓" : i + 1}</i>{m.title}</button></li>
  {/each}
</ol>
{#if !unit.view.begun}
  <div class="prompt"><Markdown text={milestone.prompt} /></div>
  <div class="slip start"><p>A project lives in an ordinary folder, so you can also open it in your own editor or terminal. It will be created here:<br><code>{unit.view.folder}</code></p><button class="button main" onclick={begin}>Start project</button></div>
{:else}
  <div class="two">
    {#key milestone.id}<Brief>
      <Markdown text={milestone.prompt} />
      <Hints total={milestone.hints.total} opened={milestone.hints.opened} onopen={async hint => (await act("hint", { milestone: milestone.id, hint }))?.text} />
      <p class="small folder">Your files: <code>{unit.view.folder}</code></p>
    </Brief>{/key}
    <div>
      {#if clash}<div class="slip alert clash" role="alert"><p>{clash.path} was changed outside the app while you were editing it here.</p><p class="row"><button class="button" onclick={() => settle(clash, false)}>Use the other version</button><button class="button" onclick={() => settle(clash, true)}>Keep this version</button></p></div>{/if}
      <Files {tabs} {language} diagnostics={stale ? [] : diagnostics} onchange={change} onrun={check} onadd={unit.view.learnerMayAddFiles ? add : undefined} />
      <p class="row"><button class="button main" disabled={!!busy} onclick={check} data-action="check">{busy === "check" ? "Checking…" : `Check milestone ${milestones.indexOf(milestone) + 1}`}</button>
        {#each unit.view.tools as Tool[] as t}<button class="button" disabled={!!busy} onclick={() => use(t)} data-action={t}>{busy === t ? toolsBusy[t] : toolNames[t]}</button>{/each}
        {#if unit.view.run}<span class="row launch"><RunButton run={program} onrun={run} disabled={(!!busy && busy !== "run") || !split(args)} /><Arguments bind:value={args} onrun={run} /></span>{/if}</p>
      <div class={["results", { stale }]} data-verdict={busy ? "busy" : ran ? "ran" : help ? "helped" : !verdict ? "none" : verdict.problem ? "problem" : verdict.passed ? "passed" : "failed"}>
        {#if (busy && busy !== "run") || !(ran || help || verdict?.problem || busy) || stale}
          <Display verdict={busy ? "busy" : ran || help || verdict?.problem ? "old" : !verdict ? "none" : verdict.passed ? "passed" : "failed"} stale={stale && !busy} title={busy || !verdict || verdict.problem ? "" : verdict.passed ? "Milestone reached" : "Not yet"}>
            {#if busy}<p>{busy === "check" ? "Compiling and testing your code" : toolsSay[busy as Tool]}</p>
            {:else if !verdict && !ran && !help}<p>Checking a milestone also tests the ones before it.</p>
            {:else if stale}<p>You changed the code since this result.</p>{/if}
            {#if !busy && verdict?.tests}<Score report={verdict.tests} />{/if}
          </Display>
        {/if}
        <div class="detail">
          {#if problem}<Report {problem} />
          {:else if verdict}
            {#if verdict.own}<Versions own={verdict.own} path={milestones.find(m => m.id === checked)?.ownTests?.path ?? "tests"} />{/if}
            {#if verdict.tests}<Tests report={verdict.tests} />{/if}
            <Report report={{ diagnostics: [...verdict.tests?.diagnostics ?? [], ...verdict.own?.diagnostics ?? []] }} ran={false} apart={unfit(verdict)} warn={verdict.own?.state === "no-tests"} />
            {#if !verdict.passed && !stale && unit.status !== "done"}<div><Dispute onsend={dispute} /></div>{/if}
          {:else if ran}<section aria-label="Result"><h2 class="result-name">Run</h2><Console run={program} typing /></section>
          {:else if help}<section aria-label="Result"><h2 class="result-name">{toolNames[help.tool]}</h2><Help {help} {language} /></section>{/if}
        </div>
      </div>
    </div>
  </div>
{/if}
{#each milestones.filter(m => m.versions) as m (m.id)}<Broken versions={m.versions} given={false} {language} />{/each}
{#if unit.view.solutions}<Solutions solutions={unit.view.solutions} {language} />{/if}

<style>
  .intro, .prompt { margin-bottom: 20px }
  .milestones { display: flex; flex-wrap: wrap; gap: 12px 0; margin: 0 0 24px -26px; clip-path: inset(-9px -9px -9px 26px) } .milestones:has(:focus-visible) { clip-path: inset(-9px -9px -9px 20px) } .milestones:has(:focus-visible) li::before { clip-path: inset(0 0 0 6px) } /* every milestone has a cable before it, and the one that would start a row is cut off */
  .milestones li { display: flex; align-items: center } .milestones li::before { content: ""; width: 26px; height: 5px; background: var(--line) } .milestones .done + li::before { background: #27b566 }
  .milestones button { display: flex; align-items: center; gap: 10px; min-height: 46px; padding: 0 17px 0 10px; border: 1px solid var(--edge); border-radius: 8px; background: linear-gradient(var(--key), var(--key2)); box-shadow: 0 3px 0 var(--edge); font-weight: 620; transition: transform .09s, box-shadow .09s }
  .milestones [aria-pressed=true] { background: light-dark(#1c2022, #edf0ef); color: light-dark(#fff, #14181a); transform: translateY(3px); box-shadow: none }
  .milestones i { width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; background: light-dark(#dbe0e1, #14181a); color: light-dark(#14181a, #edf0ef); font: 560 13px/1 var(--fm) } .milestones .done i { background: #27b566; color: #04200f }
  .start { display: flex; justify-content: space-between; align-items: center; gap: 16px 28px; flex-wrap: wrap } .clash { margin-bottom: 12px } .clash .row { margin: 10px 0 0 }
  .two { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.8fr); gap: 24px 36px; align-items: start } .row { margin: 14px 0 18px } .launch { flex: 1 1 380px; margin: 0; flex-wrap: nowrap } .detail h2 { margin-bottom: 10px } .folder { margin: 0 }
  .detail { display: grid; gap: 16px; margin-top: 16px } .detail :global(ul:empty) { display: none } .stale .detail { opacity: .5 }
  @container (max-width: 860px) { .two { grid-template-columns: minmax(0, 1fr) } }
</style>
