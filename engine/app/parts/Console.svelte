<script lang="ts">
  // The screen of a program that is running, with a line to type into.
  import { tick } from "svelte";
  import type { LiveRun } from "../live.svelte.ts";
  import type { Piece } from "../log.ts";
  import { still } from "../ropes.svelte.ts";
  import Output from "./Output.svelte";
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
  const loop = "Look for a loop that never ends";
  // what the display says beside its title, and a longer word under it
  const [says, hint] = $derived.by((): [string, string?] => {
    if (run.state !== "over") return [{ none: "", building: "Compiling…", running: "Running", lost: "Cut off" }[run.state]];
    switch (report!.state) {
      case "ok": return ["Finished with exit code 0"];
      case "crashed": return [report!.exited ? `Ended with exit code ${report!.exitCode}` : "Compiled, then crashed"];
      case "timed-out": return ["Stopped, out of time", `It worked for a whole minute without a pause. ${loop}.`];
      case "too-much-output": return ["Stopped, too much output", `It printed without stopping. ${loop}.`];
      case "too-much-memory": return ["Stopped, too much memory", `It kept asking for more memory. ${loop} and keeps adding something.`];
      case "stopped": return ["Stopped"];
      case "build-failed": return ["Did not compile"];
      default: return [""];
    }
  });
  const bad = $derived(run.state === "lost" || (!!report && !["ok", "stopped"].includes(report.state)));
</script>

{#snippet piece(p: Piece)}{#if p.from === "in"}<b><span class="hidden">{"You typed "}</span><i aria-hidden="true">{"> "}</i>{p.text}</b>{:else if p.from === "app"}<i>{p.text}</i>{:else if p.from === "err"}<span class="err">{p.text}</span>{:else}{p.text}{/if}{/snippet}

{#if report?.state === "problem"}<Report problem={report.problem} />
{:else}
  <div class="console">
    <p class="hidden" role="status">{says}</p>
    {#if report?.state !== "build-failed"}
      <Output title="Program output" {says} {bad} busy={run.busy} waiting={run.state === "building"} lines={5} log bind:frame={glass} bind:screen onscroll={() => { if (screen) follow = screen.scrollHeight - screen.scrollTop - screen.clientHeight < 40; }}>
        {#each run.log.head as p}{@render piece(p)}{/each}{#if run.log.left}<i>{`\n… ${run.log.left.toLocaleString("en")} characters left out …\n`}</i>{/if}{#each run.log.tail as p}{@render piece(p)}{/each}{#if report && !run.log.head.length}<span class="dim">It printed nothing.</span>{/if}
        {#snippet below()}{#if typing}
          <form onsubmit={send}>
            <label><span aria-hidden="true">&gt;</span><span class="hidden">Type into the program</span><input bind:value={text} readonly={!open} aria-disabled={!open} placeholder={open ? "Type here and press Enter" : ""} autocomplete="off" autocapitalize="off" spellcheck="false" /></label>
            <button type="button" class="button" aria-disabled={!open} onclick={end}>End input</button>
          </form>
        {/if}{/snippet}
      </Output>
    {/if}
    {#if hint}<p class="hint">{hint}</p>{/if}
    {#if report}<Report {report} ran={false} />{/if}
  </div>
{/if}

<style>
  .console :global(.output) { scroll-margin: calc(var(--top) + 12px) 0 124px }
  b { font-weight: 680 } i { font-style: normal; color: var(--lcddim) }
  form { display: flex; align-items: center; gap: 10px; padding: 8px 10px 11px 16px; border-top: 1px dashed var(--lcddim) } label { flex: 1; display: flex; align-items: center; gap: 9px; font: 680 14px/1.6 var(--fm); font-stretch: 82% }
  input { flex: 1; min-height: 44px; padding: 0 8px; margin-left: -8px; border: 0; background: none; color: inherit; font: inherit } input:focus-visible { outline: 2px solid var(--lcdink); outline-offset: -2px; border-radius: 5px } input::placeholder { color: var(--lcddim); font-weight: 440; opacity: 1 }
  .hint { margin-top: 10px }
</style>
