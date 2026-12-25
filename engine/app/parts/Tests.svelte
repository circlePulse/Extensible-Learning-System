<script lang="ts">
  import type { TestCase, TestReport } from "../../types.ts";
  import { count, groupsOf } from "../groups.ts";
  import Meter from "./Meter.svelte";
  import Output from "./Output.svelte";
  let { report }: { report: TestReport } = $props();
  const name = (s: string) => { const t = s.split("::").at(-1)!.replaceAll("_", " "); return t[0].toUpperCase() + t.slice(1); };
  const good = $derived(report.tests.filter(t => t.state === "passed").length);
  const word = { passed: "Passed", failed: "Failed", crashed: "Crashed", "timed-out": "Too slow" };
  const groups = $derived(groupsOf(report)), most = $derived(Math.max(...groups.map(g => g.total))), longest = $derived(Math.max(...groups.map(g => count(g).length)));
  const lamp = { done: "Finished", wrong: "Not yet", waiting: "Still to be written" };
</script>

{#snippet message(t: TestCase)}{t.message}{#if t.at}{" "}<span class="place">{t.at.path}, line {t.at.line}</span>{/if}{/snippet}
{#snippet list(tests: TestCase[])}
  <ul class="tests">
    {#each tests as t, i (t.file + t.name)}
      <li class={t.state} data-test={t.name} style:--i={i}>
        <p><i></i><span>{name(t.name)}</span><b>{word[t.state]}</b></p>
        {#if t.state !== "passed"}
          <dl>
            {#if t.called}<dt>Called</dt><dd>{t.called}</dd>{/if}
            {#if t.expected !== undefined}<dt>Expected</dt><dd>{t.expected}</dd><dt>Got</dt><dd>{t.got}</dd>{/if}
          </dl>
          {#if t.message}<p class="message">{@render message(t)}</p>{/if}
          {#if t.output}<div class="printed"><Output title="Printed by your code">{t.output}</Output></div>{/if}
        {/if}
      </li>
    {/each}
  </ul>
{/snippet}

{#if report.state === "tests-do-not-fit" && !report.tests.length}
  <p class="fit"><b>Your code compiles, but the tests cannot use it.</b> A function is probably missing, or has a different name, or takes or returns a different type than the task describes. The compiler explains where:</p>
{/if}
{#if groups.length}
  <div class="drawers" style:--most={most} style:--count="{longest}ch">
    {#each groups as g (g.name)}
      <details class={g.state} data-group={g.name} open={g.state !== "done"}>
        <summary><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M4.500 2.500 8 6 4.500 9.500" /></svg><i class="lamp"><span class="hidden">{lamp[g.state]}:</span></i><span class={{ code: g.code }}>{g.name}</span><Meter value={g.good} bad={g.bad} total={g.total} /><em>{count(g)}</em></summary>
        <div class="in">
          {#if g.todo}<p class="note">{@render message(g.todo)}</p>{:else if g.tests.length}{@render list(g.tests)}{/if}
          {#if g.missing}<p class="note">{g.missing}</p>{/if}
        </div>
      </details>
    {/each}
  </div>
{:else}
  {#if report.tests.length}<p class="sum"><Meter value={good} bad={report.tests.length - good} total={report.tests.length} label="{good} of {report.tests.length} tests passed" /><span>{good} of {report.tests.length} {report.tests.length === 1 ? "test" : "tests"} passed</span></p>{/if}
  {@render list(report.tests)}
{/if}
{#if report.state === "tests-do-not-fit" && report.tests.length}<p class="fit after">The compiler explains what is missing, or has a different name:</p>{/if}

<style>
  .fit { margin-bottom: 14px } .after { margin: 0 }
  .sum { --each: 26px; display: flex; align-items: center; gap: 14px; margin-bottom: 6px; font: 500 13px/1 var(--fm); font-stretch: 85%; color: var(--mut); white-space: nowrap }
  li { padding: 10px 0; border-bottom: 1px solid var(--line); animation: rise .3s calc(var(--i) * 55ms) var(--out) both }
  li > p:first-child { display: flex; align-items: baseline; gap: 11px } li > p > span:first-of-type { flex: 1 } b { white-space: nowrap; font-weight: 620 }
  li i, .lamp { flex: none; width: 11px; height: 11px; border-radius: 50%; background: var(--err) } .passed i, .done .lamp { background: #27b566; box-shadow: 0 0 8px #27b56688 } .waiting .lamp { background: light-dark(#0b101338, #ffffff30); box-shadow: inset 0 1px 2px #0006 }
  .passed b { color: var(--ok) } li:not(.passed) b { color: var(--err) }
  dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 3px 16px; margin: 7px 0 0 22px; font-size: 15px } dt { color: var(--mut) } dd { font: 430 13px/1.75 var(--fm); font-stretch: 80%; overflow-wrap: anywhere; white-space: pre-wrap }
  .place { color: var(--mut) }
  .message { font-size: 15px; margin: 6px 0 0 22px; white-space: pre-wrap } .printed { margin: 9px 0 0 22px }
  .fit b { white-space: normal }

  .drawers { display: grid; gap: 10px } details { border-radius: 8px; background: light-dark(#fbfcfb, #15181a); box-shadow: inset 0 1px var(--shine), 0 0 0 1px light-dark(#0b10132b, #ffffff21) }
  summary { display: flex; align-items: center; gap: 12px; min-height: 48px; padding: 6px 18px 6px 12px; border-radius: 8px; list-style: none } summary::-webkit-details-marker { display: none }
  summary > span { flex: 1; font: 640 16px/1.2 var(--f); overflow-wrap: anywhere } summary > .code { font: 600 15px/1.2 var(--fm); font-stretch: 84% }
  /* The lights and the counts end where they end in Score, on the display above. */
  summary :global(.meter) { --each: 20px; gap: 3px; justify-content: flex-end; flex: 0 1 auto; width: calc(var(--most) * 23px); max-width: 34% } em { min-width: var(--count); margin-left: 2px; text-align: right; font: 430 14px/1.2 var(--fm); font-stretch: 82%; color: var(--mut); white-space: nowrap }
  svg { flex: none; width: 14px; fill: none; stroke: var(--mut); stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; transition: rotate .2s } [open] svg { rotate: 90deg }
  .in { padding: 0 18px 4px 16px; border-top: 1px solid var(--line) } .in li:last-child { border: 0 } .note { font-size: 15px; padding: 12px 0 } .in ul + .note { border-top: 1px solid var(--line) }
  .lamp { position: relative }
  @container (max-width: 520px) { summary :global(.meter) { display: none } }
</style>
