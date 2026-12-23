<script lang="ts">
  // What a program printed or what the compiler said, on the display with the dark frame and the lamp. The glass is green,
  // and orange when something went wrong. Nothing else in the app looks like this, so output is always known at a glance.
  import type { Snippet } from "svelte";
  import Scope from "./Scope.svelte";
  // says: a few words on how it went. lines: keeps room for that many. code: lines stay whole and scroll sideways
  let { title, says = "", bad = false, busy = false, waiting = false, code = false, lines, log = false, frame = $bindable(), screen = $bindable(), onscroll, children, below }: {
    title: string; says?: string; bad?: boolean; busy?: boolean; waiting?: boolean; code?: boolean; lines?: number; log?: boolean;
    frame?: HTMLElement; screen?: HTMLElement; onscroll?: () => void; children: Snippet; below?: Snippet;
  } = $props();
  let more = $state(false), wider = $state(false); // there is more further down, or to the right
  function look(e: HTMLElement) {
    const now = () => { more = e.scrollHeight - e.scrollTop - e.clientHeight > 4; wider = e.scrollWidth - e.scrollLeft - e.clientWidth > 4; }, size = new ResizeObserver(now), text = new MutationObserver(now);
    size.observe(e); text.observe(e, { childList: true, characterData: true, subtree: true }); e.addEventListener("scroll", now); now();
    return () => { size.disconnect(); text.disconnect(); };
  }
</script>

<div class={["output", { bad, busy }]} role="group" aria-label={title} bind:this={frame}>
  <header><i></i><b>{title}</b>{#if says}<span>{says}</span>{/if}</header>
  <div class="lcd glass">
    <div class={["view", { more, wider }]}>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex (it scrolls, so the keyboard has to reach it) -->
      <pre tabindex="0" class={{ code }} role={log ? "log" : undefined} aria-label={log ? title : undefined} style:--lines={lines} bind:this={screen} {onscroll} {@attach look}>{@render children()}</pre>
      {#if waiting}<div class="wait"><Scope busy /></div>{/if}
    </div>
    {@render below?.()}
  </div>
</div>

<style>
  .output { padding: 0 7px 7px; border-radius: 10px; background: linear-gradient(light-dark(#2b3235, #1b1f21), light-dark(#171b1d, #0a0c0d)); box-shadow: inset 0 1px #ffffff24, inset 0 0 0 1px light-dark(#0b0d0e, #ffffff17), 0 2px 5px #0005 }
  header { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 10px; min-height: 38px; padding: 5px 9px; color: #e9edec; font: 640 14px/1.4 var(--f) } header span { margin-left: auto; color: #b9c3c5; font: 500 13px/1.4 var(--fm); font-stretch: 85%; overflow-wrap: anywhere }
  header b { font-weight: 640 } header i { flex: none; width: 11px; height: 11px; border-radius: 50%; background: #27b566; box-shadow: 0 0 9px #27b566aa; transition: background .2s } .busy i { animation: on 1s ease-in-out infinite alternate } @keyframes on { from { opacity: .3 } } .bad i { background: #ff5a3c; box-shadow: 0 0 10px #ff5a3ccc } .bad header span { color: #ff9c85 }
  .glass { padding: 0; border-radius: 5px; overflow: hidden; animation: power .38s var(--out) } .bad .glass { animation-name: surge }
  .bad .glass { --lcd: light-dark(#ffd3b4, #47210f); --lcd2: light-dark(#ffb88c, #5e2a12); --lcdink: light-dark(#3a1203, #ffd0b5); --lcdedge: light-dark(#b8683a, #000); --lcddim: light-dark(#6b3d25, #dca88c); --lcdbad: light-dark(#7d1200, #ffb3a0) }
  @keyframes power { from { clip-path: inset(0 0 100% 0); filter: brightness(1.8) } } @keyframes surge { 0% { filter: brightness(1.7) saturate(.4) } 35% { filter: brightness(.84) } 60% { filter: brightness(1.1) } }
  .view { position: relative } .more::after, .wider::before { content: ""; position: absolute; inset: auto 0 0; height: 44px; background: linear-gradient(#0000, var(--lcd2)); pointer-events: none } .wider::before { inset: 0 0 0 auto; height: auto; width: 44px; background: linear-gradient(90deg, #0000, var(--lcd2)) } .wait { position: absolute; inset: 50% 16px auto; translate: 0 -50% }
  pre { min-height: calc(var(--lines, 1) * 1lh + 26px); max-height: 340px; padding: 13px 16px; overflow: auto; font: 440 14px/1.62 var(--fm); font-stretch: 82%; white-space: pre-wrap; overflow-wrap: anywhere; scrollbar-color: var(--lcddim) #0000 } .code { max-height: 640px; white-space: pre; overflow-wrap: normal } pre:focus-visible { outline: 2px solid var(--lcdink); outline-offset: -4px }
  pre :global(.bad) { color: var(--lcdbad); font-weight: 680 } pre :global(.strong) { font-weight: 680 } pre :global(.dim) { color: var(--lcddim) }
  /* the first line that is not as it should be */
  pre :global(.here) { display: block; margin-inline: -16px; padding-inline: 16px; background: color-mix(in srgb, var(--lcdink) 15%, #0000); box-shadow: inset 5px 0 var(--lcdink); font-weight: 680 }
  pre :global(.err) { color: var(--lcdbad); font-weight: 480 } pre :global(.apart) { display: block; margin-top: 9px; padding-top: 9px; border-top: 1px dashed var(--lcddim) }
</style>
