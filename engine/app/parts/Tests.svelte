<script lang="ts">
  import type { TestReport } from "../../types.ts";
  let { report }: { report: TestReport } = $props();
  const name = (s: string) => { const t = s.replaceAll("_", " "); return t[0].toUpperCase() + t.slice(1); };
  const word = { passed: "Passed", failed: "Failed", crashed: "Crashed", "timed-out": "Too slow" };
</script>

{#if report.state === "tests-do-not-fit"}
  <p class="fit"><b>Your code compiles, but the tests cannot use it.</b> A function probably has a different name, or takes or returns a different type than the task describes. The compiler explains where:</p>
{/if}
<ul class="tests">
  {#each report.tests as t (t.file + t.name)}
    <li class={t.state} data-test={t.name}>
      <p><span>{name(t.name)}</span><b>{word[t.state]}</b></p>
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
  li { padding: 9px 0; border-bottom: 1px solid var(--line) }
  li > p:first-child { display: flex; justify-content: space-between; gap: 16px } b { white-space: nowrap }
  .passed b { color: var(--ok) } li:not(.passed) b { color: var(--err) }
  dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 2px 14px; margin-top: 4px; font-size: 15px } dt { color: var(--mut) } dd { font-family: var(--fm); overflow-wrap: anywhere; white-space: pre-wrap }
  .place { color: var(--mut) }
  .message { font-size: 15px; margin-top: 4px; white-space: pre-wrap } pre { margin-top: 8px; font-size: 14px } pre span { display: block; color: var(--com); font-size: 13px }
  .fit b { white-space: normal }
</style>
