<script lang="ts">
  import { tick } from "svelte";
  import { still } from "../ropes.svelte.ts";
  import Markdown from "./Markdown.svelte";
  let { total, opened, onopen }: { total: number; opened: string[]; onopen: (hint: number) => Promise<string | undefined> } = $props();
  let more = $state<string[]>([]), button = $state<HTMLElement>();
  const all = $derived([...opened, ...more]);
  async function open() {
    const t = await onopen(all.length);
    if (!t) return;
    more = [...more, t];
    await tick();
    button?.scrollIntoView({ block: "nearest", behavior: still() ? "auto" : "smooth" }); // it stands under the new hint, which can open below the edge
  }
</script>

{#if total}
  <div class="hints">
    {#if all.length}<ol>{#each all as h}<li><Markdown text={h} /></li>{/each}</ol>{/if}
    <button bind:this={button} class="button" disabled={all.length >= total} onclick={open}>{!all.length ? "Hint" : all.length >= total ? "No more hints" : "Next hint"}</button>
  </div>
{/if}

<style>
  .button { scroll-margin-bottom: 90px } /* clear of the bar at the bottom of the page */
  ol { margin-bottom: 14px; display: grid; gap: 10px } li { padding: 11px 16px; border-radius: 8px; background: light-dark(#fff3cf, #3a311a); box-shadow: inset 0 0 0 1px light-dark(#d9a51466, #d9a51440); font-size: 16px; animation: rise .3s var(--out) } li :global(code) { background: light-dark(#0b101312, #ffffff1a) !important }
</style>
