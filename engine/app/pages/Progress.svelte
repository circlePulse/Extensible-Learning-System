<script lang="ts">
  import type { Summary } from "../../backup.ts";
  import { api, download, type CourseSummary } from "../api.ts";
  import { unitsOf } from "../course.ts";
  import Drop, { type Chosen } from "../parts/Drop.svelte";
  import Meter from "../parts/Meter.svelte";
  import Resets from "../parts/Resets.svelte";
  import Ways, { type Way } from "../parts/Ways.svelte";
  import { when } from "../when.ts";
  type Copy = { name: string; at: string; why: string; summary?: Summary };
  type Look = { savedAt: string; here: Summary; file: Summary; merged: Summary; news: boolean; clashes: { unit: string; what: "code" | "project" | "reset"; kept: "here" | "file"; title: string }[] };
  let { course, changed }: { course: CourseSummary; changed: () => Promise<void> } = $props();

  let now = $state<{ here: Summary; folder: string; copies: Copy[] }>(), fault = $state(""), busy = $state("");
  let chosen = $state.raw<File>(), look = $state.raw<Look>(), way = $state<Way>("merge"), sure = $state("");
  let done = $state<{ text: string; copy: string }>(); // the copy to go back to
  const base = $derived(`courses/${course.id}/progress`), total = $derived(unitsOf(course).length);
  const empty = $derived(!!look && !look.here.answers && !look.here.code && !look.here.projects && !look.here.resets && !look.here.finished && !look.here.started);
  const after = $derived(look && (way === "merge" ? look.merged : look.file)), lost = $derived(look ? look.merged.finished - look.file.finished : 0);

  const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const inShort = (s: Summary) => [`${s.finished} of ${total} units finished`, s.code && `code in ${count(s.code, "exercise")}`, s.projects && count(s.projects, "project")].filter(Boolean).join(", ");
  const reasons: Record<string, string> = { merge: "Before a file was merged in", replace: "Before a file replaced it", restore: "Before an earlier copy was put back" };
  const rows: [string, (s: Summary) => string | number][] = [["Units finished", s => s.finished], ["Units started", s => s.started], ["Answers and steps", s => s.answers], ["Exercises with code", s => s.code], ["Projects", s => s.projects], ["Units waiting after a reset", s => s.resets], ["Last worked on", s => when(s.last)]];
  const shown = $derived(look ? rows.filter(([, get]) => [look!.here, look!.file, after!].some(s => get(s) !== 0)) : []);
  const change = (a: string | number, b: string | number) => a === b ? "" : Number(a) < Number(b) ? "less" : "more";
  const both = $derived(look?.clashes.filter(c => c.what !== "reset") ?? []), resetThere = $derived(look?.clashes.filter(c => c.what === "reset") ?? []);

  const read = async () => { now = await api(base); };
  $effect(() => { read().catch(e => { fault = e.message; }); });
  async function attempt(what: string, act: () => Promise<unknown>) {
    if (busy) return;
    busy = what; fault = "";
    try { await act(); } catch (e) { fault = (e as Error).message; }
    busy = "";
  }
  const save = () => attempt("save", () => {
    const d = new Date(), day = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, "0")).join("-");
    return download(`${base}/file`, `${course.id}-progress-${day}.json`);
  });
  const open = ([{ file }]: Chosen[]) => attempt("look", async () => { done = undefined; look = undefined; look = await api<Look>(`${base}/look`, file); chosen = file; way = "merge"; });
  const settle = async (text: string, copy: string) => { look = undefined; chosen = undefined; sure = ""; done = { text, copy }; await read(); await changed(); };
  const bring = () => attempt("bring", async () => { const { copy } = await api(`${base}/bring/${way}`, chosen); await settle(empty ? "Your progress is here." : way === "merge" ? "Both are merged." : "What was here has been replaced.", copy); });
  const back = (name: string, text: string) => attempt("back", async () => { const { copy } = await api(`${base}/restore`, { name }); await settle(text, copy); });
</script>

<section class="panel top">
  <div>
    <h1>Progress</h1>
    <p class="gap md">Everything you did in this course fits in one file: your history, your code and your projects. Save a copy to keep it safe, or to carry on with another computer.</p>
    <p class="save row"><button class="button main" disabled={!!busy || !now} onclick={save} data-action="save-copy">{busy === "save" ? "Saving…" : "Save a copy"}</button><span class="small flat">It goes to your downloads.</span></p>
  </div>
  <div class="lcd now">
    {#if now}
      <p class="lights" style:--lit="var(--lcdink)" style:--unlit="light-dark(#1a220d26, #d9ecae22)"><Meter value={now.here.finished} {total} label="{now.here.finished} of {total} units finished" /></p>
      {#each inShort(now.here).split(", ") as line}<p>{line}</p>{/each}
      <p>Last worked on: {when(now.here.last)}</p>
    {/if}
  </div>
  {#if now?.here.leftOut.length}<p class="small flat out">Not in the file, because they are links, larger than 10 MB, or belong to Git: {#each now.here.leftOut as f, i}{i ? ", " : ""}<code>{f}</code>{/each}</p>{/if}
</section>

<section class="panel">
  <h2>Bring in a copy</h2>
  {#if done}
    <div class="slip good gap done" role="status"><p><b>{done.text}</b> What you had before is kept under Earlier copies.</p><p class="row"><button class="button" disabled={!!busy} onclick={() => back(done!.copy, "It is as it was before.")} data-action="undo">Undo</button><a class="button" href="#/{course.id}">Course map</a></p></div>
  {/if}
  {#if !look}
    <Drop accept=".json,application/json" button="Choose a file" busy={busy === "look"} onchoose={open}>
      <p>Drop a progress file here. You will see what it changes before anything happens.</p>
    </Drop>
  {:else}
    <p class="gap">From <b>{chosen?.name}</b>, saved {when(look.savedAt)}.</p>
    {#if !empty}<Ways bind:way />{/if}
    <div class="well table">
      <table>
        <thead><tr><td></td><th scope="col">Here now</th><th scope="col">In the file</th><th scope="col" class="after">Afterwards</th></tr></thead>
        <tbody>{#each shown as [name, get]}<tr><th scope="row">{name}</th><td>{get(look.here)}</td><td>{get(look.file)}</td><td class={["after", change(get(after!), get(look.here))]}>{get(after!)}</td></tr>{/each}</tbody>
      </table>
    </div>
    {#if way === "merge" && !look.news}<p class="gap">Everything in this file is already here, so there is nothing to merge.</p>{/if}
    {#if way === "merge" && look.news && both.length}
      <p class="gap">Changed in both places, so the newer version stays:</p>
      <ul class="plain clashes">{#each both as c (c.unit + c.what)}<li><span>{c.title}{c.what === "project" ? " (project)" : ""}</span><span class="small flat">{c.kept === "here" ? "the one here" : "the one in the file"}</span></li>{/each}</ul>
    {/if}
    {#if way === "merge" && look.news && resetThere.length}
      <p class="gap">Reset on one side, so older work in these units stays out:</p>
      <ul class="plain clashes">{#each resetThere as c (c.unit + c.kept)}<li><span>{c.title}</span><span class="small flat">{c.kept === "here" ? "you reset it here" : "you reset it in the file"}</span></li>{/each}</ul>
    {/if}
    {#if way === "replace" && lost > 0}<p class="gap no">{count(lost, "unit")} you finished here {lost === 1 ? "is" : "are"} not finished in the file.</p>{/if}
    {#if look.file.gone}<p class="small gap flat">The file also has history for {count(look.file.gone, "unit")} that {look.file.gone === 1 ? "is" : "are"} not in this course any more. It is kept.</p>{/if}
    <p class="gap">What you have now is saved first, so you can undo this. Only bring in files you saved yourself, because the code in them runs when you check it.</p>
    <p class="gap row"><button class="button main" disabled={!!busy || (way === "merge" && !look.news)} onclick={bring} data-action="bring">{busy === "bring" ? "Bringing it in…" : empty ? "Bring it in" : way === "merge" ? "Merge" : "Replace"}</button><button class="button" disabled={!!busy} onclick={() => { look = undefined; }}>Cancel</button></p>
  {/if}
  {#if fault}<p class="slip alert gap" role="alert">{fault}</p>{/if}
</section>

{#if now?.copies.length}
  <section class="panel">
    <h2>Earlier copies</h2>
    <p class="gap md">Whenever a file is brought in, what you had is kept here first. The copies are in <code>{now.folder}/backups/{course.id}</code>.</p>
    <ul class="plain gap copies">
      {#each now.copies as c (c.name)}
        <li data-copy={c.name}>
          <span><b>{when(c.at)}</b><br><span class="small">{reasons[c.why] ?? "Saved by the app"}. {c.summary ? `${inShort(c.summary)}.` : "This copy is damaged and can't be used."}</span></span>
          {#if sure === c.name}<span class="row"><button class="button main" disabled={!!busy} onclick={() => back(c.name, "The earlier copy is back.")}>Put it back</button><button class="button" onclick={() => { sure = ""; }}>Cancel</button></span>
          {:else if c.summary}<button class="button" disabled={!!busy} onclick={() => { sure = c.name; }}>Go back to this</button>{/if}
          {#if sure === c.name}<p class="small">It takes the place of what you have now, and that is saved first.</p>{/if}
        </li>
      {/each}
    </ul>
  </section>
{/if}

<Resets {course} changed={async () => { await Promise.all([read(), changed()]); }} />

<style>
  .top { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr)); gap: 24px 40px; align-items: center } .save { margin-top: 20px } .out { grid-column: 1 / -1 } .now { min-height: 130px } .lights { display: flex; margin-bottom: 10px } .lights :global(.good) { box-shadow: none } .flat { margin: 0 }
  .done { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px 24px; animation: rise .3s var(--out) }
  .table { margin-top: 18px; padding: 8px 20px; overflow-x: auto } table { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: 16px } th, td { padding: 9px 14px 9px 0; text-align: left; font-weight: 400 } tr + tr > *, tbody tr > * { border-top: 1px solid var(--line) } thead th { font: 600 13px/1.3 var(--f); font-stretch: 112%; color: var(--mut) } td { font: 500 13.5px/1.4 var(--fm); font-stretch: 85% }
  .after { padding-left: 14px; background: light-dark(#0b10130a, #ffffff0a) } .more, .less { font-weight: 700 } .more { color: var(--ok) } .less { color: var(--err) }
  .clashes { max-width: 640px } .clashes li, .copies li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 24px } .copies li { padding: 12px 0 } .copies li > :first-child { flex: 1 1 320px } .copies .small { margin: 0 } .copies p { width: 100%; animation: rise .25s var(--out) }
  @media (max-width: 640px) { .table { padding: 6px 12px } table { font-size: 14px } th, td { padding-right: 8px } td { font-size: 12px } .after { padding-left: 8px } }
</style>
