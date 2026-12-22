<script lang="ts">
  import { api } from "../api.ts";
  type Item = { id?: string; title?: string; summary?: string; units?: number; done?: number; folder?: string; errors?: string[] };
  let items = $state<Item[]>();
  let fault = $state("");
  api<Item[]>("courses").then(all => {
    if (all.length === 1 && all[0].id) location.replace(`#/${all[0].id}`);
    else items = all;
  }, e => { fault = e.message; });
</script>

{#if fault}<section class="panel"><p>{fault}</p></section>{/if}
{#each items ?? [] as c}
  <section class="panel">
    {#if c.errors}
      <h1>This course has mistakes in it</h1>
      <p class="gap">Nothing here is your fault. The course file needs fixing: <code>{c.folder}</code></p>
      <ul class="plain gap">{#each c.errors as e}<li><code>{e}</code></li>{/each}</ul>
    {:else}
      <h1>{c.title}</h1>
      <p class="gap">{c.summary}</p>
      <p class="gap row"><a class="button main" href="#/{c.id}">Open</a> {c.done} of {c.units} units finished</p>
    {/if}
  </section>
{/each}
