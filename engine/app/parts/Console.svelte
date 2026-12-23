<script lang="ts">
  // The screen of a program that is running, with a line to type into.
  import { tick } from "svelte";
  import type { LiveRun } from "../live.svelte.ts";
  import type { Piece } from "../log.ts";
  import { still } from "../ropes.svelte.ts";
  import Report from "./Report.svelte";
  let { run, typing }: { run: LiveRun; typing: boolean } = $props();
  let glass = $state<HTMLElement>(), screen = $state<HTMLElement>(), text = $state(""), ended = $state(false), follow = true;

  $effect(() => { if (run.state === "building") { ended = false; text = ""; follow = true; tick().then(reveal); } });
  // The line to type into can start below the edge of the window, and output pushes it down. After the start the page only moves for somebody who is typing.
  function reveal() { glass?.scrollIntoView({ block: "nearest", behavior: still() ? "instant" : "smooth" }); }
  // stays with the newest line, unless the learner is reading further up
  $effect(() => { void run.log; if (follow) tick().then(() => { if (screen) screen.scrollTop = screen.scrollHeight; if (glass?.querySelector("form")?.contains(document.activeElement)) reveal(); }); });
  // both stay where the keyboard can reach them when the program is over, so that the focus is not lost
  const open = $derived(run.state === "running" && !ended);
  function send(e: SubmitEvent) { e.preventDefault(); if (!open) return; follow = true; run.type(text); text = ""; }
  function end() { if (!open) return; ended = true; run.end(); }

  const { report } = $derived(run);
  const said = $derived(run.state === "building" ? "Compiling…" : run.state === "running" ? "Running" : run.state === "lost" ? "It was cut off." : !report ? "" : {
    "ok": "It ended with exit code 0.", "crashed": report.exited ? `It ended with exit code ${report.exitCode}.` : "It compiled, then crashed.", "stopped": "It was stopped.",
    "timed-out": "It worked for a whole minute without a pause, so it was stopped. Look for a loop that never ends.",
    "too-much-output": "It printed without stopping, so it was stopped. Look for a loop that never ends.",
    "too-much-memory": "It kept asking for more memory, so it was stopped. Look for a loop that never ends and keeps adding something.",
    "build-failed": "It does not compile yet.", "problem": "",
  }[report.state]);
</script>

{#snippet piece(p: Piece)}{#if p.from === "in"}<b><span class="hidden">{"You typed "}</span><i aria-hidden="true">{"> "}</i>{p.text}</b>{:else if p.from === "app"}<i>{p.text}</i>{:else if p.from === "err"}<em>{p.text}</em>{:else}{p.text}{/if}{/snippet}

{#if report?.state === "problem"}<Report problem={report.problem} />
{:else}
  <div class="console">
    {#if report?.state !== "build-failed"}
      <div class={["glass", { typing }]} bind:this={glass}>
        <!-- svelte-ignore a11y_no_noninteractive_tabindex (it scrolls, so the keyboard has to reach it) -->
        <pre class="screen" role="log" aria-label="Program output" tabindex="0" bind:this={screen} onscroll={() => { if (screen) follow = screen.scrollHeight - screen.scrollTop - screen.clientHeight < 40; }}><span>Program output</span>{#each run.log.head as p}{@render piece(p)}{/each}{#if run.log.left}<i>{`\n… ${run.log.left.toLocaleString("en")} characters left out …\n`}</i>{/if}{#each run.log.tail as p}{@render piece(p)}{/each}</pre>
        {#if typing}
          <form onsubmit={send}>
            <label><span aria-hidden="true">&gt;</span><span class="hidden">Type into the program</span><input bind:value={text} readonly={!open} aria-disabled={!open} placeholder={open ? "Type here and press Enter" : ""} autocomplete="off" autocapitalize="off" spellcheck="false" /></label>
            <button type="button" class="button" aria-disabled={!open} onclick={end}>End input</button>
          </form>
        {/if}
      </div>
    {/if}
    <p class={["said", { live: run.busy }]} role="status">{#if run.busy}<i></i>{/if}{said}</p>
    {#if report}<Report report={{ ...report, state: "build-failed" }} notes={run.notes} />{/if}
  </div>
{/if}

<style>
  .glass { scroll-margin: calc(var(--top) + 12px) 0 124px; background: var(--code); border-radius: 8px; box-shadow: inset 0 0 0 1px var(--hair), inset 0 3px 7px #000a, 0 1px var(--shine); overflow: hidden }
  .screen { background: none; box-shadow: none; white-space: pre-wrap; overflow-wrap: anywhere; min-height: 118px; max-height: 340px; overflow: auto } .screen > span:first-child { display: block; color: var(--com); font-size: 12.5px }
  pre em { font-style: normal; color: var(--errc) } pre b { font-weight: 560; color: var(--glow) } pre i { font-style: normal; color: var(--com) }
  form { display: flex; align-items: center; gap: 10px; padding: 8px 10px 11px 17px; border-top: 1px solid #ffffff1f } label { flex: 1; display: flex; align-items: center; gap: 9px; color: var(--glow); font: 560 13.5px/1.7 var(--fm); font-stretch: 80% }
  input { flex: 1; min-height: 44px; padding: 0 8px; margin-left: -8px; border: 0; background: none; color: var(--glow); font: inherit } input:focus-visible, .screen:focus-visible { outline: 2px solid light-dark(#5d9bff, #62a0ff); outline-offset: -2px; border-radius: 8px } input::placeholder { color: var(--com); font-weight: 400; opacity: 1 }
  .said { display: flex; align-items: center; gap: 10px; min-height: 27px; margin: 10px 0 0; font-weight: 620 } .said i { width: 11px; height: 11px; border-radius: 50%; background: #27b566; animation: on 1s ease-in-out infinite alternate } @keyframes on { from { opacity: .3 } }
  .console :global(.diagnostics), .console :global(.warnings) { margin-top: 10px }
</style>
