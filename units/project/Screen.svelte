<script lang="ts">
  import { onDestroy, untrack } from "svelte";
  import type { ScreenProps } from "../../engine/app/api.ts";
  import Dispute from "../../engine/app/parts/Dispute.svelte";
  import Files, { type Tab } from "../../engine/app/parts/Files.svelte";
  import Hints from "../../engine/app/parts/Hints.svelte";
  import Markdown from "../../engine/app/parts/Markdown.svelte";
  import Report from "../../engine/app/parts/Report.svelte";
  import Solutions from "../../engine/app/parts/Solutions.svelte";
  import Tests from "../../engine/app/parts/Tests.svelte";
  import type { Verdict } from "../../engine/code-task.ts";
  let { unit, language, act, reload }: ScreenProps = $props();

  type File = { path: string; content: string; disk?: string; theirs?: string }; // disk: what the folder held when last seen
  const seen = (files: { path: string; content: string }[]): File[] => files.map(f => ({ ...f, disk: f.content }));
  let files = $state.raw<File[]>(untrack(() => seen(unit.view.files)));
  let verdict = $state.raw<Verdict & { milestones: Record<string, boolean> }>(), checked = $state(""), judged = $state(""), busy = $state(""), ran = $state.raw<any>();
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
  const now = $derived(JSON.stringify(files.map(f => [f.path, f.content]))), stale = $derived((!!verdict || !!ran) && judged !== now); // a result belongs to the code that was sent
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
    if (r) { ran = undefined; verdict = r; judged = sent; checked = id; if (!r.problem) latest = { ...latest, ...r.milestones }; if (r.passed) chosen = undefined; if (unit.status === "done" && !unit.view.solutions) await reload(); }
    busy = "";
  }
  async function run() {
    if (busy) return;
    busy = "run";
    if (!await save()) { busy = ""; return; }
    const sent = now, r = await act("run");
    if (r) { verdict = undefined; ran = r; judged = sent; }
    busy = "";
  }
  async function dispute(note: string) { if (await act("dispute", { milestone: checked, note })) await reload(); }
  const report = $derived(verdict?.tests ?? ran?.report), problem = $derived(verdict?.tests?.problem ?? ran?.report.problem);
</script>

<svelte:window onfocus={look} />
{#if unit.view.intro}<div class="intro"><Markdown text={unit.view.intro} /></div>{/if}
<ol class="milestones" aria-label="Milestones">
  {#each milestones as m, i}
    <li><button class={{ done: done(m.id) }} aria-pressed={m === milestone} data-milestone={m.id} data-done={done(m.id)} onclick={() => { chosen = m.id; }}><i>{done(m.id) ? "✓" : i + 1}</i>{m.title}</button></li>
  {/each}
</ol>
<div class="prompt"><Markdown text={milestone.prompt} /></div>
{#if !unit.view.begun}
  <div class="lcd start"><p>A project lives in an ordinary folder, so you can also open it in your own editor or terminal. It will be created here:<br><code>{unit.view.folder}</code></p><button class="button main" onclick={begin}>Start project</button></div>
{:else}
  <div class="two">
    <div>
      {#if clash}<div class="lcd clash" role="alert"><p>{clash.path} was changed outside the app while you were editing it here.</p><p class="row"><button class="button" onclick={() => settle(clash, false)}>Use the other version</button><button class="button" onclick={() => settle(clash, true)}>Keep this version</button></p></div>{/if}
      <Files {tabs} {language} diagnostics={stale ? [] : report?.diagnostics ?? []} onchange={change} onrun={check} onadd={unit.view.learnerMayAddFiles ? add : undefined} />
      <p class="row"><button class="button main" disabled={!!busy} onclick={check} data-action="check">{busy === "check" ? "Checking…" : `Check milestone ${milestones.indexOf(milestone) + 1}`}</button>
        {#if unit.view.canRun}<button class="button" disabled={!!busy} onclick={run} data-action="run">{busy === "run" ? "Running…" : "Run"}</button>{/if}</p>
      {#key milestone.id}<Hints total={milestone.hints.total} opened={milestone.hints.opened} onopen={async hint => (await act("hint", { milestone: milestone.id, hint }))?.text} />{/key}
      <p class="small folder">Your files: <code>{unit.view.folder}</code></p>
    </div>
    <div class={["results", { stale }]} data-verdict={busy ? "busy" : ran ? "ran" : !verdict ? "none" : verdict.problem ? "problem" : verdict.passed ? "passed" : "failed"}>
      <div role="status">
        {#if verdict && !verdict.problem}<h2 class={verdict.passed ? "yes" : "no"}>{verdict.passed ? "Milestone reached" : "Not yet"}</h2>
        {:else if !verdict && !ran}<p class="small">Checking a milestone also tests the ones before it.</p>{/if}
        {#if (verdict || ran) && stale}<p class="small">You changed the code since this result.</p>{/if}
      </div>
      {#if problem}<Report {problem} />
      {:else if verdict?.tests}
        <div class="gap"><Tests report={verdict.tests} /></div>
        <div class="gap"><Report report={{ ...verdict.tests, state: "build-failed", stdout: "", stderr: "" }} notes={verdict.notes} /></div>
        {#if !verdict.passed && !stale && unit.status !== "done"}<div class="gap"><Dispute onsend={dispute} /></div>{/if}
      {:else if ran}<Report report={ran.report} notes={ran.notes} />{/if}
    </div>
  </div>
{/if}
{#if unit.view.solutions}<Solutions solutions={unit.view.solutions} {language} />{/if}

<style>
  .intro, .prompt { margin-bottom: 20px } .milestones { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 20px }
  .milestones button { display: flex; align-items: center; gap: 10px; min-height: 46px; padding: 0 16px 0 10px; border: 1px solid #9ba199; border-radius: 6px; background: #f6f7f2; box-shadow: 0 3px 0 #9ba199; font-weight: 600 }
  .milestones [aria-pressed=true] { background: #1e2321; color: #fff; transform: translateY(3px); box-shadow: none }
  .milestones i { width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; background: #cdd2ca; color: var(--ink); font: 500 14px/1 var(--fm) } .milestones .done i { background: #2c9a55; color: #fff }
  .start { display: flex; justify-content: space-between; align-items: center; gap: 16px 28px; flex-wrap: wrap } .clash { margin-bottom: 12px } .clash .row { margin: 10px 0 0 }
  .two { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); gap: 24px 36px; align-items: start } .row { margin: 14px 0 } .folder { margin-top: 16px }
  .stale > :not([role=status]) { opacity: .5 }
  @media (max-width: 900px) { .two { grid-template-columns: minmax(0, 1fr) } }
</style>
