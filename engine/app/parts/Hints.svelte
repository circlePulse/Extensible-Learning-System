<script lang="ts">
  import { tick } from "svelte";
  import { still } from "../ropes.svelte.ts";
  import Markdown from "./Markdown.svelte";
  let { total, opened, onopen }: { total: number; opened: string[]; onopen: (hint: number) => Promise<string | undefined> } = $props();
  let more = $state<Record<number, string>>({}), button = $state<HTMLElement>();
  // the unit brings the open hints along when it is loaded again, so those that were opened here have their place in the row
  const all = $derived(Object.values<string>({ ...more, ...opened }));
  async function open() {
    const at = all.length, t = await onopen(at);
    if (!t) return;
    more[at] = t;
    await tick();
    button?.scrollIntoView({ block: "nearest", behavior: still() ? "auto" : "smooth" }); // it stands under the new hint, which can open below the edge
  }
</script>

{#if total}
  <div class="hints">
    {#if all.length}<ol>{#each all as h, i}<li class="slip"><span class="tape">Hint {i + 1}</span><Markdown text={h} /></li>{/each}</ol>{/if}
    <button bind:this={button} class="button" disabled={all.length >= total} onclick={open}>{!all.length ? "Hint" : all.length >= total ? "No more hints" : "Next hint"}</button>
  </div>
{/if}

<style>
  .button { scroll-margin-bottom: 90px } /* clear of the bar at the bottom of the page */
  ol { margin-bottom: 14px; display: grid; gap: 10px } li { font-size: 16px; animation: rise .3s var(--out) }
</style>
