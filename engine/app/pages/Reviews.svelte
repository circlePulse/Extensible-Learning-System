<script lang="ts">
  import { tick } from "svelte";
  import { api, type CourseSummary } from "../api.ts";
  import { when } from "../when.ts";
  type Review = { unit: string; title: string; prompt?: string; at: string; note: string; shown: string; milestone?: string; files: { path: string; content: string }[]; removed?: boolean };
  let { course }: { course: CourseSummary } = $props();
  let reviews = $state<Review[]>(), fault = $state(""), copied = $state(-1);
  $effect(() => { api<Review[]>(`courses/${course.id}/reviews`).then(r => { reviews = r; }, e => { fault = e.message; }); });
  const text = (r: Review) => [`I think this answer is right, but the app rejected it.`, `Course: ${course.id}, unit: ${r.unit}${r.milestone ? `, milestone: ${r.milestone}` : ""} (${r.title})`, r.prompt && `Task:\n${r.prompt}`,
    ...r.files.map(f => `${f.path}:\n\`\`\`\n${f.content.trimEnd()}\n\`\`\``), `The app said: ${r.shown}`, r.note && `Why I think it is right: ${r.note}`].filter(Boolean).join("\n\n");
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
  <p class="gap md">When you press “I think my answer is right”, the answer is kept here. Copy it into a chat with someone who knows the language. If it turns out to be right, it can be added to the course so that it is accepted from then on.</p>
  {#if fault}<p class="lcd gap" role="alert">{fault}</p>{/if}
  {#if reviews && !reviews.length}<p class="gap">Nothing is set aside.</p>{/if}
</section>
{#each reviews ?? [] as r, i}
  <section class={["panel", { removed: r.removed }]} data-review={r.unit}>
  {#if r.removed}
    <p role="status">Removed “{r.title}”.</p><button class="button" id="remove-{i}" aria-label="Undo removing {r.title}" onclick={() => remove(r, i, false)}>Undo</button>
  {:else}
    <h2>{r.title}</h2>
    <p class="small">{when(r.at)}</p>
    <pre class="screen out">{text(r)}</pre>
    <p class="gap row"><button class="button" onclick={() => copy(r, i)}>{copied === i ? "Copied" : "Copy"}</button> <a href="#/{course.id}/unit/{r.unit}">Open the unit</a> <button class="link remove" id="remove-{i}" aria-label="Remove {r.title}" onclick={() => remove(r, i, true)}>Remove</button></p>
  {/if}
  </section>
{/each}

<style>
  .removed { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px 24px; padding-block: 14px; animation: rise .25s var(--out) }
  .remove { margin-left: auto; color: var(--err) }
</style>
