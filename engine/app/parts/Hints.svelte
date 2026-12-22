<script lang="ts">
  import Markdown from "./Markdown.svelte";
  let { total, opened, onopen }: { total: number; opened: string[]; onopen: (hint: number) => Promise<string | undefined> } = $props();
  let more = $state<string[]>([]);
  const all = $derived([...opened, ...more]);
  async function open() { const t = await onopen(all.length); if (t) more = [...more, t]; }
</script>

{#if total}
  <div class="hints">
    {#if all.length}<ol>{#each all as h}<li><Markdown text={h} /></li>{/each}</ol>{/if}
    <button class="button" disabled={all.length >= total} onclick={open}>{!all.length ? "Hint" : all.length >= total ? "No more hints" : "Next hint"}</button>
  </div>
{/if}

<style>
  ol { margin-bottom: 12px; display: grid; gap: 8px } li { padding: 6px 0 6px 14px; border-left: 3px solid var(--own) }
</style>
