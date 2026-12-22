<script lang="ts">
  import CodeView from "./CodeView.svelte";
  import Markdown from "./Markdown.svelte";
  let { solutions, language }: { solutions: { title: string; tradeoff?: string; files: { path: string; content: string }[] }[]; language: string } = $props();
</script>

<section class="solutions">
  <h2>{solutions.length > 1 ? "Ways to solve it" : "One way to solve it"}</h2>
  {#each solutions as s, i}
    <details open={i === 0}><summary>{s.title}</summary>
      {#if s.tradeoff}<Markdown text={s.tradeoff} />{/if}
      {#each s.files as f}{#if s.files.length > 1}<p class="small">{f.path}</p>{/if}<CodeView code={f.content} {language} label={f.path} />{/each}
    </details>
  {/each}
</section>

<style>
  .solutions { display: grid; gap: 12px; margin-top: 34px; padding-top: 26px; border-top: 1px solid var(--line) } details { max-width: 900px } details :global(.md) { margin: 10px 0 } details :global(.listing) { margin-top: 8px }
</style>
