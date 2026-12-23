<script lang="ts">
  import { onDestroy } from "svelte";
  import type { Setup } from "../../types.ts";
  import { api, lines, type CourseSummary } from "../api.ts";
  import Markdown from "../parts/Markdown.svelte";
  type Row = { id: string; title: string; state: "passed" | "failed" | "unchecked"; version?: string; results?: { what: string; ok: boolean; detail?: string; note?: boolean }[] };
  let { course, refresh }: { course: CourseSummary; refresh: () => Promise<void> } = $props();
  let setup = $state<Setup>(), rows = $state<Row[]>([]), waiting = $state<string[]>([]), fault = $state("");
  const word = { passed: "Passed", failed: "Failed", unchecked: "Not checked" };
  const total = $derived(rows.flatMap(r => r.results ?? []).filter(r => !r.note)), bad = $derived(total.filter(r => !r.ok).length);
  const groups = $derived([...course.modules.map(m => ({ id: m.id, title: m.title, rows: rows.filter(r => m.units.some(u => u.id === r.id)) }))].filter(g => g.rows.length));
  const count = (g: { rows: Row[] }, state: Row["state"]) => g.rows.filter(r => r.state === state).length;

  // Libraries are fetched while this page is open, so it asks again until they are there.
  let timer: ReturnType<typeof setTimeout> | undefined, gone = false;
  const look = () => api<Setup>(`courses/${course.id}/setup`).then(s => { setup = s; if (!gone && s.tools.some(t => t.busy)) timer = setTimeout(look, 1500); }, e => { fault = e.message; });
  onDestroy(() => { gone = true; clearTimeout(timer); });
  $effect(() => {
    look();
    api<Row[]>(`courses/${course.id}/checks`).then(r => { rows = r; }, e => { fault = e.message; });
  });
  async function check(only?: string[]) {
    fault = ""; waiting = only ?? rows.map(r => r.id);
    try { await lines(`courses/${course.id}/checks`, only ? { only } : {}, (r: Row & { fault?: string }) => { if (r.fault) fault = [fault, r.fault].filter(Boolean).join("\n\n"); else rows = rows.map(x => x.id === r.id ? r : x); if (r.id) waiting = waiting.filter(w => w !== r.id); }); }
    catch (e) { fault = (e as Error).message; }
    waiting = [];
    await refresh();
  }
</script>

{#snippet list(some: Row[])}
  <ul class="plain">
    {#each some as r (r.id)}
      <li data-check={r.id} data-state={r.state}>
        <details open={r.state === "failed"}>
          <summary><span>{r.title}</span><span class={["state", waiting.includes(r.id) ? "wait" : r.state === "passed" ? "yes" : "no"]}><i></i>{waiting.includes(r.id) ? "Waiting" : word[r.state]}</span></summary>
          {#if r.results}
            <ul class="results">{#each r.results as x}<li class={x.ok ? "" : "no"}>{x.note ? "·" : x.ok ? "✓" : "✗"} {x.what}{#if x.detail}<br><code>{x.detail}</code>{/if}</li>{/each}</ul>
            {#if !r.results.length}<p class="small">Nothing here needs the compiler.</p>{/if}
          {:else if r.state === "passed"}<p class="small">Passed before the course was published, with version {r.version}. Check it here to see the details.</p>{/if}
          <p><button class="link" disabled={!setup?.ok || waiting.length > 0} onclick={() => check([r.id])}>Check this again</button></p>
        </details>
      </li>
    {/each}
  </ul>
{/snippet}

<section class="panel">
  <h1>Setup</h1>
  <p class="gap">The app runs your code with the tools on this computer.</p>
  {#if !setup}<p class="gap">{fault || "Looking at your tools…"}</p>
  {:else}
    <ul class="plain gap tools">
      {#each setup.tools as t}
        <li><b>{t.name}</b><b class={["state", t.ok ? "yes" : t.busy ? "wait" : t.optional ? "off" : "no"]}><i></i>{t.ok ? "Ready" : t.busy ? "Fetching" : t.optional ? "Not installed" : "Missing"}</b>
          <div><p class="small">{t.found ?? `Needs ${t.needed}`}</p>{#if t.busy}<p role="status">Fetching this from the internet and getting it ready. It happens once and can take a minute.</p>{:else if t.fix}<Markdown text={t.fix} />{/if}{#if !t.ok && !t.busy && t.some}<p class="small">{t.optional ? "Only optional units need it. They can be skipped, and the others work without it." : "Only some units need it. The others work without it."}</p><p><button class="link" onclick={() => { setup = undefined; look(); }}>Look again</button></p>{/if}</div></li>
      {/each}
    </ul>
  {/if}
</section>
<section class="panel">
  <div class="head"><h1>Course check</h1><button class="button main" disabled={!setup?.ok || waiting.length > 0} onclick={() => check()}>{waiting.length ? `Checking, ${waiting.length} to go…` : "Check everything"}</button></div>
  <p class="gap md">Every unit is tested with the real compiler before you see it. Listed correct answers must be accepted, listed wrong answers must be rejected, and code must do what the lesson says. A unit that fails is held back. Coding tasks are tried with many answers, so checking everything takes several minutes.</p>
  {#if total.length}<p class="gap" role="status"><b class={bad ? "no" : "yes"}>{total.length - bad} of {total.length} checks passed on this computer.</b></p>{/if}
  {#if fault}<div class="slip alert gap" role="alert"><Markdown text={fault} /></div>{/if}
  <div class="gap">
    {#each groups as g (g.id)}
      {#if g.title}
        <details class="module" open={groups.length < 3 || count(g, "failed") > 0 || g.rows.some(r => waiting.includes(r.id))}>
          <summary><span>{g.title}</span><span class={count(g, "passed") === g.rows.length ? "yes" : "no"}>{count(g, "passed")} of {g.rows.length} passed</span></summary>
          {@render list(g.rows)}
        </details>
      {:else}{@render list(g.rows)}{/if}
    {/each}
  </div>
</section>

<style>
  .head { display: flex; justify-content: space-between; align-items: center; gap: 12px 24px; flex-wrap: wrap }
  .tools li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0 20px } .tools li > div { grid-column: 1 / -1; display: grid; gap: 8px; min-width: 0; overflow-wrap: anywhere } .tools .small { margin: 0 }
  .state { display: inline-flex; align-items: center; gap: 9px } .state i { flex: none; width: 11px; height: 11px; border-radius: 50%; background: var(--err) } .yes i { background: #27b566; box-shadow: 0 0 8px #27b56688 } .off i { background: light-dark(#0b101338, #ffffff30); box-shadow: inset 0 1px 2px #0006 } .wait i { background: var(--own); animation: wait 1s ease-in-out infinite alternate } @keyframes wait { from { opacity: .25 } }
  summary { display: flex; align-items: center; justify-content: space-between; gap: 16px; list-style: none } summary::-webkit-details-marker { display: none } summary::before { content: ""; flex: none; width: 7px; height: 7px; margin: 0 -4px 0 2px; border: solid var(--mut); border-width: 0 2px 2px 0; rotate: -45deg; transition: rotate .2s var(--out) } details[open] > summary::before { rotate: 45deg } summary > :first-child { flex: 1 }
  .module { margin-top: 10px; padding: 6px 18px; border-radius: 9px; background: var(--pn2); box-shadow: inset 0 2px 5px #0b101326 } .module > summary { min-height: 40px; font-weight: 640 } .module > :global(ul) { padding-bottom: 8px }
  .results { padding: 0 0 6px 20px; font-size: 16px } .results li { border: 0; padding: 2px 0 } code { font-size: 13px; white-space: pre-wrap }
</style>
