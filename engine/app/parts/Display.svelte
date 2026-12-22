<script lang="ts">
  // The display above the results of a check. Its backlight changes with the verdict, and the words always say it too.
  import { tick, type Snippet } from "svelte";
  import { still } from "../ropes.svelte.ts";
  import Scope from "./Scope.svelte";
  let { verdict, title = "", stale = false, children }: { verdict: string; title?: string; stale?: boolean; children?: Snippet } = $props();
  let box = $state<HTMLElement>(), last: string | undefined;
  // a result that arrives below the edge of the window is brought into view
  $effect(() => { const s = verdict; if (last && s !== last) tick().then(() => box?.scrollIntoView({ block: "nearest", behavior: still() ? "instant" : "smooth" })); last = s; });
</script>

<div class={["lcd", "display", verdict, { stale }]} role="status" bind:this={box}>
  {#if title}<h2>{title}</h2>{/if}
  {@render children?.()}
  {#if verdict === "none" || verdict === "busy"}<Scope busy={verdict === "busy"} />{/if}
</div>

<style>
  .display { scroll-margin-bottom: 190px; transition: --a .3s, --b .3s } h2 { font-size: 26px; font-stretch: 116% } .display :global(p) { margin: 0; color: inherit; font-size: inherit } .display :global(.scope) { margin-top: 11px }
  .passed { --lcd: light-dark(#9df0b2, #11402a); --lcd2: light-dark(#6ddc92, #0f5c38); --lcdink: light-dark(#06270f, #a4ffc6); --lcdedge: light-dark(#2d8a50, #000) } .failed { --lcd: light-dark(#ffd3b4, #47210f); --lcd2: light-dark(#ffb88c, #5e2a12); --lcdink: light-dark(#3a1203, #ffd0b5); --lcdedge: light-dark(#b8683a, #000) } .problem { --lcd: light-dark(#ffe59c, #403309); --lcd2: light-dark(#ffd35e, #56440b); --lcdink: light-dark(#2c2100, #ffe9a6); --lcdedge: light-dark(#a37b10, #000) }
  .passed:not(.stale), .failed:not(.stale) { animation: light .5s var(--out) } @keyframes light { 0% { filter: brightness(1.5) saturate(.4) } 30% { filter: brightness(.86) } 55% { filter: brightness(1.12) } }
  .passed:not(.stale)::after { content: ""; position: absolute; inset: 0; border-radius: inherit; background: linear-gradient(100deg, #0000 35%, #ffffffb0 50%, #0000 65%) 160% 0 / 250% 100% no-repeat; animation: sweep .9s .15s var(--out) both; pointer-events: none } @keyframes sweep { from { background-position: 160% 0 } to { background-position: -80% 0 } }
  .stale { opacity: .7 }
</style>
