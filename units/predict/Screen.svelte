<script lang="ts">
  import type { ScreenProps } from "../../engine/app/api.ts";
  import CodeView from "../../engine/app/parts/CodeView.svelte";
  import Markdown from "../../engine/app/parts/Markdown.svelte";
  import Question from "../../engine/app/parts/Question.svelte";
  import Report from "../../engine/app/parts/Report.svelte";
  let { unit, language, act }: ScreenProps = $props();
  let seen = $state<any>(), busy = $state(false), round = $state(0);
  async function guess(a: unknown) { busy = true; const r = await act("guess", a); busy = false; seen = r; return r?.grade; }
</script>

{#if unit.view.intro}<div class="intro"><Markdown text={unit.view.intro} /></div>{/if}
<div class="two">
  <CodeView code={unit.view.code} {language} />
  <div>
    {#key round}<Question question={unit.view.question} onanswer={guess} />{/key}
    {#if busy}<p>Running it to find out…</p>{/if}
    {#if seen}
      <div class="lcd gap"><Markdown text={seen.explain} /></div>
      <p class="gap"><button class="button" onclick={() => { seen = undefined; round++; }}>Try again</button></p>
    {/if}
  </div>
</div>
{#if seen}
  <section class="real">
    <h2>What really happened</h2>
    {#if seen.surprise.length}<p class="lcd">This is not what the course promised, so the course is wrong here, not you. {seen.surprise.join(" ")}</p>{/if}
    <Report report={seen.report} problem={seen.report.problem} />
  </section>
{/if}

<style>
  .intro { margin-bottom: 22px } .two { display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); gap: 24px 36px; align-items: start } .real { margin-top: 30px; display: grid; gap: 14px }
  @media (max-width: 900px) { .two { grid-template-columns: minmax(0, 1fr) } }
</style>
