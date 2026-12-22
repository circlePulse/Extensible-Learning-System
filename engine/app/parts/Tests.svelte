<script lang="ts">
  import type { TestReport } from "../../types.ts";
  import Meter from "./Meter.svelte";
  let { report }: { report: TestReport } = $props();
  const name = (s: string) => { const t = s.replaceAll("_", " "); return t[0].toUpperCase() + t.slice(1); };
  const good = $derived(report.tests.filter(t => t.state === "passed").length);
  const word = { passed: "Passed", failed: "Failed", crashed: "Crashed", "timed-out": "Too slow" };
</script>

{#if report.state === "tests-do-not-fit"}
  <p class="fit"><b>Your code compiles, but the tests cannot use it.</b> A function probably has a different name, or takes or returns a different type than the task describes. The compiler explains where:</p>
{/if}
{#if report.tests.length}<p class="sum"><Meter value={good} bad={report.tests.length - good} total={report.tests.length} label="{good} of {report.tests.length} tests passed" /><span>{good} of {report.tests.length} {report.tests.length === 1 ? "test" : "tests"} passed</span></p>{/if}
<ul class="tests">
  {#each report.tests as t, i (t.file + t.name)}
    <li class={t.state} data-test={t.name} style:--i={i}>
      <p><i></i><span>{name(t.name)}</span><b>{word[t.state]}</b></p>
      {#if t.state !== "passed"}
        <dl>
          {#if t.called}<dt>Called</dt><dd>{t.called}</dd>{/if}
          {#if t.expected !== undefined}<dt>Expected</dt><dd>{t.expected}</dd><dt>Got</dt><dd>{t.got}</dd>{/if}
        </dl>
        {#if t.message}<p class="message">{t.message}{#if t.at}{" "}<span class="place">{t.at.path}, line {t.at.line}</span>{/if}</p>{/if}
        {#if t.output}<pre class="screen"><span>Printed by your code</span>{t.output}</pre>{/if}
      {/if}
    </li>
  {/each}
</ul>

<style>
  .fit { margin-bottom: 14px }
  .sum { --each: 26px; display: flex; align-items: center; gap: 14px; margin-bottom: 6px; font: 500 13px/1 var(--fm); font-stretch: 85%; color: var(--mut); white-space: nowrap }
  li { padding: 10px 0; border-bottom: 1px solid var(--line); animation: rise .3s calc(var(--i) * 55ms) var(--out) both }
  li > p:first-child { display: flex; align-items: baseline; gap: 11px } li > p > span:first-of-type { flex: 1 } b { white-space: nowrap; font-weight: 620 }
  li i { flex: none; width: 11px; height: 11px; border-radius: 50%; background: var(--err); box-shadow: inset 0 1px #fff6 } .passed i { background: #27b566; box-shadow: inset 0 1px #fff8, 0 0 8px #27b56688 }
  .passed b { color: var(--ok) } li:not(.passed) b { color: var(--err) }
  dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 3px 16px; margin: 7px 0 0 22px; font-size: 15px } dt { color: var(--mut) } dd { font: 430 13px/1.75 var(--fm); font-stretch: 80%; overflow-wrap: anywhere; white-space: pre-wrap }
  .place { color: var(--mut) }
  .message { font-size: 15px; margin: 6px 0 0 22px; white-space: pre-wrap } pre { margin: 9px 0 0 22px } pre span { display: block; color: var(--com) }
  .fit b { white-space: normal }
</style>
