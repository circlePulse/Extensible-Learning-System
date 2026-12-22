<script lang="ts">
  import type { CourseSummary } from "../api.ts";
  import Notice from "../parts/Notice.svelte";
  import Status from "../parts/Status.svelte";
  let { course }: { course: CourseSummary } = $props();
  const units = $derived(course.modules.flatMap(m => m.units));
  const done = $derived(units.filter(u => u.status === "done").length);
  const next = $derived(units.find(u => u.id === course.last && u.status !== "done") ?? units.find(u => !u.status || u.status === "started") ?? units.find(u => u.status === "review"));
</script>

<Notice {course} />
{#each course.modules as m}
  <section class="panel">
    <div class="head">
      <div>
        {#if m.part}<p class="kind">{m.part}</p>{/if}
        <h1>{m.title}</h1>
        <p class="gap">{m.goal}</p>
      </div>
      {#if next && m.units.includes(next)}
        <a class="button main" href="#/{course.id}/unit/{next.id}">{done || next.status ? "Continue" : "Start"}</a>
      {/if}
    </div>
    <ol class="units">
      {#each m.units as u, i}
        <li><a href="#/{course.id}/unit/{u.id}"><span class="no">{i + 1}</span><span class="name">{u.title}</span><span class="type">{u.label}</span><Status unit={u} /></a></li>
      {/each}
    </ol>
  </section>
{/each}

<style>
  .head { display: flex; justify-content: space-between; align-items: end; gap: 16px 32px; flex-wrap: wrap }
  .units { margin-top: 24px; border-top: 1px solid var(--line) }
  .units a { display: grid; grid-template-columns: 2.2em minmax(0, 1fr) 6em 8em; gap: 4px 12px; align-items: center; min-height: 50px; padding: 6px 8px; border-bottom: 1px solid var(--line); color: inherit; text-decoration: none }
  .units a:hover { background: #f1f2ec }
  .no { color: var(--mut); font-variant-numeric: tabular-nums }
  .name { font-weight: 600 }
  .type { color: var(--mut); font-size: 15px }
  @media (max-width: 640px) { .units a { grid-template-columns: 1.6em minmax(0, 1fr) auto } .type { grid-column: 2; grid-row: 2 } }
</style>
