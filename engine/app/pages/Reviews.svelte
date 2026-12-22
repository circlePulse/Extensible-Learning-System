<script lang="ts">
  import { api, type CourseSummary } from "../api.ts";
  type Review = { unit: string; title: string; prompt?: string; at: string; note: string; shown: string; milestone?: string; files: { path: string; content: string }[] };
  let { course }: { course: CourseSummary } = $props();
  let reviews = $state<Review[]>(), fault = $state(""), copied = $state(-1);
  $effect(() => { api<Review[]>(`courses/${course.id}/reviews`).then(r => { reviews = r; }, e => { fault = e.message; }); });
  const text = (r: Review) => [`I think this answer is right, but the app rejected it.`, `Course: ${course.id}, unit: ${r.unit}${r.milestone ? `, milestone: ${r.milestone}` : ""} (${r.title})`, r.prompt && `Task:\n${r.prompt}`,
    ...r.files.map(f => `${f.path}:\n\`\`\`\n${f.content.trimEnd()}\n\`\`\``), `The app said: ${r.shown}`, r.note && `Why I think it is right: ${r.note}`].filter(Boolean).join("\n\n");
  async function copy(r: Review, i: number) { await navigator.clipboard.writeText(text(r)); copied = i; }
</script>

<section class="panel">
  <h1>Set aside</h1>
  <p class="gap md">When you press “I think my answer is right”, the answer is kept here. Copy it into a chat with someone who knows the language. If it turns out to be right, it can be added to the course so that it is accepted from then on.</p>
  {#if fault}<p class="lcd gap">{fault}</p>{/if}
  {#if reviews && !reviews.length}<p class="gap">Nothing is set aside.</p>{/if}
</section>
{#each reviews ?? [] as r, i}
  <section class="panel">
    <h2>{r.title}</h2>
    <p class="small">{new Date(r.at).toLocaleString()}</p>
    <pre class="screen">{text(r)}</pre>
    <p class="gap row"><button class="button" onclick={() => copy(r, i)}>{copied === i ? "Copied" : "Copy"}</button> <a href="#/{course.id}/unit/{r.unit}">Open the unit</a></p>
  </section>
{/each}
