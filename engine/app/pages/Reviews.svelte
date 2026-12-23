<script lang="ts">
  import { tick } from "svelte";
  import { api, type CourseSummary } from "../api.ts";
  import CodeView from "../parts/CodeView.svelte";
  import Markdown from "../parts/Markdown.svelte";
  import Output from "../parts/Output.svelte";
  type From = { course: string; about: string; part?: string; module: string; goal: string; title: string; label: string };
  type Review = {
    unit: string; at: string; note: string; shown: string; why?: string; files: { path: string; content: string }[]; removed?: boolean;
    from?: From; task?: string; // missing when the unit left the course before these were saved with the answer
    today: boolean; // the task is taken from the course as it is now
    here: boolean; // the unit is in the course
  };
  let { course }: { course: CourseSummary } = $props();
  const id = $props.id();
  let reviews = $state<Review[]>(), fault = $state(""), copied = $state(-1);
  $effect(() => { api<Review[]>(`courses/${course.id}/reviews`).then(r => { reviews = r; }, e => { fault = e.message; }); });
  const name = (r: Review) => r.from?.title ?? r.unit;
  const place = (f: From) => [f.course, f.part, f.module, f.label].filter(Boolean).join(" › ");
  const lost = "This unit is not in the course any more, and its task was not saved with the answer.";
  const today = "This answer was saved without its task, so this is the task as the course has it today.";
  const fenced = (s: string) => { const f = "`".repeat(Math.max(3, ...[...s.matchAll(/`+/g)].map(m => m[0].length + 1))); return `${f}\n${s.trimEnd()}\n${f}`; };
  // everything on the page, for someone who knows neither the course nor this app
  const text = (r: Review) => [
    `I am taking a course in an app that checks my answers by running them. It rejected this one, but I think it is right. Is it?`,
    r.from ? `Course: ${r.from.course}. ${r.from.about}\n${r.from.part ? `${r.from.part}\n` : ""}Module: ${r.from.module}. ${r.from.goal}\n${r.from.label}: ${r.from.title} (${r.unit})` : `Course: ${course.title}. ${course.summary}\nUnit: ${r.unit}`,
    `The task:\n\n${r.task ?? lost}${r.today ? `\n\n(${today})` : ""}`,
    `My answer:\n\n${r.files.map(f => `${f.path}:\n${fenced(f.content)}`).join("\n\n")}`,
    `What the app said: ${r.shown}${r.why ? `\n\n${fenced(r.why)}` : ""}`,
    r.note && `Why I think it is right: ${r.note}`,
  ].filter(Boolean).join("\n\n");
  async function copy(r: Review, i: number) { await navigator.clipboard.writeText(text(r)); copied = i; }
  // A removed answer leaves a line with Undo in its place until the page is left.
  async function remove(r: Review, i: number, removed: boolean) {
    fault = "";
    try { await api(`courses/${course.id}/reviews/remove`, { unit: r.unit, at: r.at, removed }); } catch (e) { fault = (e as Error).message; return; }
    r.removed = removed; copied = -1;
    await tick();
    document.getElementById(`remove-${i}`)?.focus();
  }
</script>

<section class="panel">
  <h1>Set aside</h1>
  <p class="gap md">When you press “I think my answer is right”, the answer is kept here. Copy it into a chat with someone who knows the language: the copy explains the task too. If it turns out to be right, it can be added to the course so that it is accepted from then on.</p>
  {#if fault}<p class="slip alert gap" role="alert">{fault}</p>{/if}
  {#if reviews && !reviews.length}<p class="gap">Nothing is set aside.</p>{/if}
</section>
{#each reviews ?? [] as r, i}
  <section class={["panel", { removed: r.removed }]} data-review={r.unit}>
  {#if r.removed}
    <p role="status">Removed “{name(r)}”.</p><button class="button" id="remove-{i}" aria-label="Undo removing {name(r)}" onclick={() => remove(r, i, false)}>Undo</button>
  {:else}
    {#if r.from}<p class="small place">{place(r.from)}</p>{/if}
    <h2 id="{id}-{i}">{name(r)}</h2>
    <p class="small">Set aside on {new Date(r.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</p>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (it scrolls, so the keyboard has to reach it) -->
    <div class="well about" tabindex="0" role="group" aria-labelledby="{id}-{i}">
      {#if r.from}<div><h3>What this module teaches</h3><p>{r.from.goal}</p></div>{/if}
      <div><h3>The task</h3>{#if r.task}<Markdown text={r.task} />{:else}<p>{lost}</p>{/if}{#if r.today}<p class="small note">{today}</p>{/if}</div>
      <div><h3>Your answer</h3>{#each r.files as f}<p class="mono file">{f.path}</p><CodeView code={f.content} language={course.language} label={f.path} />{/each}</div>
      <div><h3>What the app said</h3><p>{r.shown}</p>{#if r.why}<div class="why"><Output title="In detail" bad>{r.why}</Output></div>{/if}</div>
      {#if r.note}<div><h3>Why you think it is right</h3><p class="own">{r.note}</p></div>{/if}
    </div>
    <p class="gap row"><button class="button" onclick={() => copy(r, i)}>{copied === i ? "Copied" : "Copy"}</button> {#if r.here}<a href="#/{course.id}/unit/{r.unit}">Open the unit</a>{:else}<span class="small flat">This unit is not in the course right now.</span>{/if} <button class="link remove" id="remove-{i}" aria-label="Remove {name(r)}" onclick={() => remove(r, i, true)}>Remove</button></p>
  {/if}
  </section>
{/each}

<style>
  .removed { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px 24px; padding-block: 14px; animation: rise .25s var(--out) }
  .remove { margin-left: auto; color: var(--err) } .flat { margin: 0 } .place { margin-bottom: 4px }
  .about { display: grid; gap: 22px; max-height: min(480px, 62vh); overflow-y: auto; padding: 18px 20px; scrollbar-width: thin }
  h3 { margin-bottom: 6px } .file { margin: 10px 0 6px; color: var(--mut) } .note { margin: 10px 0 0 } .why { margin-top: 10px } .own { white-space: pre-wrap; overflow-wrap: anywhere }
</style>
