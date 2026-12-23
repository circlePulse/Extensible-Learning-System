<script lang="ts">
  // Shown once the learner's own tests have done their job: what the versions were that they had to tell apart.
  import CodeView from "./CodeView.svelte";
  import Markdown from "./Markdown.svelte";
  // given: the first right version was the code that came with the task, not the learner's own
  type Version = { title: string; right: boolean; why: string; files: { path: string; content: string }[] };
  let { versions, given, language }: { versions: Version[]; given: boolean; language: string } = $props();
  const rows = $derived([...versions.map((v, i) => ({ ...v, name: v.right ? `Right version ${versions.slice(0, i).filter(x => x.right).length + (given ? 2 : 1)}` : `Broken version ${versions.slice(0, i).filter(x => !x.right).length + 1}` }))].sort((a, b) => Number(b.right) - Number(a.right)));
</script>

<section>
  <h2>What the versions did</h2>
  {#each rows as v}
    <details><summary>{v.name}: {v.title}</summary><Markdown text={v.why} />{#each v.files as f}{#if v.files.length > 1}<p class="small">{f.path}</p>{/if}<CodeView code={f.content} {language} label={f.path} />{/each}</details>
  {/each}
</section>

<style>
  section { display: grid; gap: 12px; margin-top: 34px; padding-top: 26px; border-top: 1px solid var(--line) } details { max-width: 900px } details :global(.md) { margin: 10px 0 } details :global(.listing) { margin-top: 8px }
</style>
