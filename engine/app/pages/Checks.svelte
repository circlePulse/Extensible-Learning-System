<script lang="ts">
  import type { Setup } from "../../types.ts";
  import { api, lines, type CourseSummary } from "../api.ts";
  import Markdown from "../parts/Markdown.svelte";
  import Status from "../parts/Status.svelte";
  type Row = { id: string; title: string; state: "passed" | "failed" | "unchecked"; version?: string; results?: { what: string; ok: boolean; detail?: string }[] };
  let { course, refresh }: { course: CourseSummary; refresh: () => Promise<void> } = $props();
  let setup = $state<Setup>(), rows = $state<Row[]>([]), waiting = $state<string[]>([]), fault = $state("");
  const word = { passed: "Passed", failed: "Failed", unchecked: "Not checked" };
  const total = $derived(rows.flatMap(r => r.results ?? [])), bad = $derived(total.filter(r => !r.ok).length);

  $effect(() => {
    api<Setup>(`courses/${course.id}/setup`).then(s => { setup = s; }, e => { fault = e.message; });
    api<Row[]>(`courses/${course.id}/checks`).then(r => { rows = r; }, e => { fault = e.message; });
  });
  async function check(only?: string[]) {
    fault = ""; waiting = only ?? rows.map(r => r.id);
    try { await lines(`courses/${course.id}/checks`, only ? { only } : {}, (r: Row) => { rows = rows.map(x => x.id === r.id ? r : x); waiting = waiting.filter(w => w !== r.id); }); }
    catch (e) { fault = (e as Error).message; }
    waiting = [];
    await refresh();
  }
</script>

<section class="panel">
  <h1>Setup</h1>
  <p class="gap">The app runs your code with the tools on this computer.</p>
  {#if !setup}<p class="gap">{fault || "Looking at your tools…"}</p>
  {:else}
    <ul class="plain gap tools">
      {#each setup.tools as t}
        <li><span><b>{t.name}</b><br><span class="small">{t.found ?? `Needs ${t.needed}`}</span>{#if t.fix}<Markdown text={t.fix} />{/if}</span><b class={t.ok ? "yes" : "no"}>{t.ok ? "Ready" : "Missing"}</b></li>
      {/each}
    </ul>
  {/if}
</section>
<section class="panel">
  <div class="head"><h1>Course check</h1><button class="button main" disabled={!setup?.ok || waiting.length > 0} onclick={() => check()}>{waiting.length ? `Checking, ${waiting.length} to go…` : "Check everything"}</button></div>
  <p class="gap md">Every unit is tested with the real compiler before you see it. Listed correct answers must be accepted, listed wrong answers must be rejected, and code must do what the lesson says. A unit that fails is held back. Coding tasks are tried with many answers, so checking everything takes several minutes.</p>
  {#if total.length}<p class="gap" role="status"><b class={bad ? "no" : "yes"}>{total.length - bad} of {total.length} checks passed on this computer.</b></p>{/if}
  {#if fault}<p class="lcd gap">{fault}</p>{/if}
  <ul class="plain gap">
    {#each rows as r (r.id)}
      <li data-check={r.id} data-state={r.state}>
        <details open={r.state === "failed"}>
          <summary><span>{r.title}</span><span class={waiting.includes(r.id) ? "" : r.state === "passed" ? "yes" : "no"}>{waiting.includes(r.id) ? "Waiting" : word[r.state]}</span></summary>
          {#if r.results}
            <ul class="results">{#each r.results as x}<li class={x.ok ? "" : "no"}>{x.ok ? "✓" : "✗"} {x.what}{#if x.detail}<br><code>{x.detail}</code>{/if}</li>{/each}</ul>
            {#if !r.results.length}<p class="small">Nothing here needs the compiler.</p>{/if}
          {:else if r.state === "passed"}<p class="small">Passed before the course was published, with version {r.version}. Check it here to see the details.</p>{/if}
          <p><button class="link" disabled={!setup?.ok || waiting.length > 0} onclick={() => check([r.id])}>Check this again</button></p>
        </details>
      </li>
    {/each}
  </ul>
</section>

<style>
  .head { display: flex; justify-content: space-between; align-items: center; gap: 12px 24px; flex-wrap: wrap }
  .tools li { display: flex; justify-content: space-between; gap: 20px; align-items: start } .tools .small { margin: 0 }
  summary { display: flex; justify-content: space-between; gap: 16px } summary::before { content: "▸"; margin-right: -6px } details[open] summary::before { content: "▾" } summary > :first-child { flex: 1 }
  .results { padding: 0 0 6px 20px; font-size: 16px } .results li { border: 0; padding: 2px 0 } code { font-size: 14px; white-space: pre-wrap }
</style>
