<script lang="ts">
  // The task, beside the editor. It stays in view and scrolls by itself, so the part that is being worked on can stand next
  // to the code. Its end fades as long as there is more to read, because many computers hide their scrollbars.
  import type { Snippet } from "svelte";
  import { still } from "../ropes.svelte.ts";
  let { children }: { children: Snippet } = $props();
  let more = $state(false), above = $state(false), screen = $state<HTMLElement>();
  function look(e: HTMLElement) {
    const now = () => {
      // It ends above the bar at the bottom, also before the page is scrolled. Far down the page it has the room that it
      // will have once it is reached, so a turn of the wheel does not get caught in it on the way.
      const top = e.parentElement!.getBoundingClientRect().top, stuck = parseFloat(getComputedStyle(e.parentElement!).top) || 0;
      e.style.setProperty("--room", `${Math.max(240, innerHeight - (top > innerHeight / 2 ? stuck : top) - 72 - 14)}px`);
      more = e.scrollHeight - e.scrollTop - e.clientHeight > 8; above = e.scrollTop > 8;
    }, size = new ResizeObserver(now), text = new MutationObserver(now);
    size.observe(e); text.observe(e, { childList: true, subtree: true, characterData: true }); e.addEventListener("scroll", now); addEventListener("scroll", now, { passive: true }); addEventListener("resize", now); now();
    return () => { size.disconnect(); text.disconnect(); removeEventListener("scroll", now); removeEventListener("resize", now); };
  }
</script>

<div class={["brief", { more, above }]}>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (it scrolls, so the keyboard has to reach it) -->
  <div class="words" role="region" aria-label="Task" tabindex={more || above ? 0 : undefined} bind:this={screen} {@attach look}>{@render children()}</div>
  <!-- a hand for the mouse: the keyboard scrolls the task itself, and a screen reader has all of it -->
  {#if more}<button tabindex="-1" aria-hidden="true" onclick={() => screen!.scrollBy({ top: screen!.clientHeight * .8, behavior: still() ? "auto" : "smooth" })}>More<svg viewBox="0 0 14 14"><path d="M7 2.500v9M3 7.500l4 4 4-4" /></svg></button>{/if}
</div>

<style>
  .brief { position: sticky; top: calc(var(--top) + 22px); min-width: 0 }
  .words { display: grid; gap: 22px; max-height: var(--room); overflow: auto; overscroll-behavior: auto; scrollbar-width: thin; padding: 2px 4px 6px 2px; --end: 0px; --start: 0px; mask-image: linear-gradient(#0000, #000 var(--start), #000 calc(100% - var(--end)), #0000 calc(100% - var(--end) * .42)) } .more .words { --end: 92px } .above .words { --start: 26px }
  /* around the frame, because the words fade at the edges and would take the outline with them */
  .words:focus-visible { outline: none } .brief:has(> .words:focus-visible) { outline: 3px solid var(--foc); outline-offset: 4px; border-radius: 4px }
  button { position: absolute; left: 50%; bottom: 4px; translate: -50% 0; display: inline-flex; align-items: center; gap: 7px; min-height: 32px; padding: 0 13px 0 15px; border: 0; border-radius: 16px; background: linear-gradient(var(--key), var(--key2)); box-shadow: inset 0 1px var(--shine), 0 0 0 1px var(--line), 0 3px 8px #0b10132e; color: var(--ink); font-size: 14px; font-weight: 600; animation: come .2s both } button:hover { filter: brightness(1.06) } button svg { width: 13px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round } @keyframes come { from { opacity: 0; translate: -50% 6px } }
  @container (max-width: 860px) { .brief { position: static } .words { max-height: none; mask-image: none } button { display: none } }
</style>
