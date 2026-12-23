<script lang="ts">
  // A program of several files that the learner can change, run and try things on. Nothing here is judged.
  import { onDestroy, tick, untrack } from "svelte";
  import type { ScreenProps } from "../../engine/app/api.ts";
  import { join, split } from "../../engine/app/arguments.ts";
  import { LiveRun } from "../../engine/app/live.svelte.ts";
  import Arguments from "../../engine/app/parts/Arguments.svelte";
  import Console from "../../engine/app/parts/Console.svelte";
  import Display from "../../engine/app/parts/Display.svelte";
  import Files, { type Tab } from "../../engine/app/parts/Files.svelte";
  import Help from "../../engine/app/parts/Help.svelte";
  import RunButton from "../../engine/app/parts/RunButton.svelte";
  import { still } from "../../engine/app/ropes.svelte.ts";
  import { toolNames, toolsBusy, toolsSay } from "../../engine/app/tools.ts";
  import type { Help as Answer, Tool } from "../../engine/assist.ts";
  import type { SourceFile } from "../../engine/types.ts";
  type Block = { files: SourceFile[]; actions: ("run" | Tool)[]; args?: string[]; typing: boolean };
  let { block, at, language, act, live }: { block: Block; at: number; language: string } & Pick<ScreenProps, "act" | "live"> = $props();

  const starter = untrack(() => block.files.map(f => ({ path: f.path, content: f.content, readonly: !f.editable, note: f.editable ? undefined : "given" })));
  let files = $state.raw<Tab[]>(starter), args = $state(untrack(() => join(block.args ?? [])));
  let busy = $state<Tool>(), help = $state.raw<Answer>(), last = $state<"run" | Tool>(), judged = $state(""), result = $state<HTMLElement>();
  const run = new LiveRun(untrack(() => live));
  onDestroy(() => run.stop());
  const tools = $derived(block.actions.filter(a => a !== "run")), canRun = $derived(block.actions.includes("run"));
  const mine = () => files.filter(f => !f.readonly).map(({ path, content }) => ({ path, content }));
  const now = $derived(JSON.stringify(files.map(f => f.content))), stale = $derived(!!last && !busy && !run.busy && judged !== now);
  const diagnostics = $derived(stale ? [] : last === "run" ? run.report?.diagnostics ?? [] : help?.tool === "test" ? help.tests.diagnostics : help?.tool === "style" ? [...help.style.diagnostics, ...help.style.advice] : help?.tool === "watch" ? [...help.watch.diagnostics, ...help.watch.findings] : help?.tool === "expand" ? help.expand.diagnostics : []);

  function change(path: string, content: string) { files = files.map(f => f.path === path ? { ...f, content } : f); }
  async function start() {
    const given = split(args);
    if (busy || run.busy || !given) return;
    last = "run"; help = undefined; judged = now;
    await run.run("run", { block: at, files: mine(), args: given });
  }
  async function use(tool: Tool) {
    if (busy || run.busy) return;
    busy = tool; last = tool; help = undefined;
    const sent = files, r = await act<Answer>("assist", { block: at, files: mine(), tool });
    judged = JSON.stringify(sent.map(f => f.content));
    if (r?.tool === "format") for (const f of r.format.files) if (files.find(x => x.path === f.path)?.content === sent.find(x => x.path === f.path)!.content) { change(f.path, f.content); judged = now; }
    help = r;
    if (!r) last = undefined;
    busy = undefined;
    await tick();
    result?.scrollIntoView({ block: "nearest", behavior: still() ? "instant" : "smooth" }); // it can come up below the edge of the window
  }
</script>

<div class="program" data-block={at}>
  <Files tabs={files} {language} {diagnostics} onchange={change} onrun={() => canRun ? start() : use(tools[0])} />
  <div class="row">
    {#if canRun}<RunButton {run} main onrun={start} disabled={!!busy || !split(args)} />{/if}
    {#if block.args}<Arguments bind:value={args} onrun={start} />{/if}
    {#each tools as t, i}<button class={["button", { main: !canRun && !i }]} disabled={!!busy || run.busy} onclick={() => use(t)} data-action={t}>{busy === t ? toolsBusy[t] : toolNames[t]}</button>{/each}
    {#if files.some((f, i) => f.content !== starter[i].content)}<button class="button" disabled={!!busy || run.busy} onclick={() => { files = starter; last = undefined; help = undefined; }}>Reset code</button>{/if}
  </div>
  {#if last}
    <div role="group" bind:this={result} class={["result", { stale }]} data-result={busy || run.busy ? "busy" : last} aria-label="Result">
      <h2 class="result-name">{last === "run" ? "Run" : toolNames[last]}{#if stale}<small>You changed the code since this result.</small>{/if}</h2>
      {#if last === "run"}<Console {run} typing={block.typing} />
      {:else if help}<Help {language} {help} />
      {:else}<Display verdict="busy"><p>{toolsSay[last]}</p></Display>{/if}
    </div>
  {/if}
</div>

<style>
  .row { margin-top: 14px } .result { margin-top: 18px; scroll-margin: calc(var(--top) + 12px) 0 90px } h2 { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 14px; margin-bottom: 9px } small { font-size: 15px; font-weight: 400; color: var(--mut) }
  .program :global(.cm-editor) { min-height: 0 } .stale > :global(:not(h2)) { opacity: .5 }
</style>
