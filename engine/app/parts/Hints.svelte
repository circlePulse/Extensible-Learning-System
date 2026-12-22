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
  ol { margin-bottom: 14px; display: grid; gap: 10px } li { padding: 11px 16px; border-radius: 8px; background: light-dark(#fff3cf, #3a311a); box-shadow: inset 0 0 0 1px light-dark(#d9a51466, #d9a51440); font-size: 16px; animation: rise .3s var(--out) } li :global(code) { background: light-dark(#0b101312, #ffffff1a) !important }
</style>
