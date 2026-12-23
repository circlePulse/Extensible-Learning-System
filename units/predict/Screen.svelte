<script lang="ts" module>
  export const wide = true; // needs the full width of the page
</script>
<script lang="ts">
  import type { ScreenProps } from "../../engine/app/api.ts";
  import CodeView from "../../engine/app/parts/CodeView.svelte";
  import Markdown from "../../engine/app/parts/Markdown.svelte";
  import Output from "../../engine/app/parts/Output.svelte";
  import Question from "../../engine/app/parts/Question.svelte";
  import Report from "../../engine/app/parts/Report.svelte";
  let { unit, language, act }: ScreenProps = $props();
  let seen = $state<any>(), busy = $state(false), round = $state(0);
  // what really happens would give the answer away, so it only comes once the question is over
  async function send(action: string, input: unknown) { busy = true; const r = await act(action === "answer" ? "guess" : action, input); busy = false; seen = r?.real; return r?.standing; }
</script>

{#if unit.view.intro}<div class="intro"><Markdown text={unit.view.intro} /></div>{/if}
<div class="two">
  <div class="program">
    <CodeView code={unit.view.code} {language} />
    {#if busy}<div class="wait"><Output title="Program output" says="Running it to find out…" busy waiting lines={2}>{""}</Output></div>{/if}
    {#if seen}
      <section class="real">
        <h2>What really happened</h2>
        {#if seen.surprise.length}<p class="slip alert">This is not what the course promised, so the course is wrong here, not you. {seen.surprise.join(" ")}</p>{/if}
        <Report report={seen.report} problem={seen.report.problem} />
      </section>
    {/if}
  </div>
  <div>
    {#key round}<Question question={unit.view.question} standing={round ? undefined : unit.view.standing} onsend={send} />{/key}
    {#if seen}
      <div class="slip why"><span class="tape">Why</span><Markdown text={seen.explain} /></div>
      <p class="again"><button class="button" onclick={() => { seen = undefined; round++; }}>Try again</button></p>
    {/if}
  </div>
</div>

<style>
  .intro { margin-bottom: 22px } .two { display: grid; grid-template-columns: fit-content(calc(100% - 336px)) minmax(0, 1fr); gap: 24px 36px; align-items: start }
  /* the program is as wide as its longest line, and what appears below it later does not change that */
  .program { display: grid; grid-template-columns: minmax(0, 1fr); gap: 20px; min-width: 50cqi } .program > :global(:not(.listing)) { contain: inline-size }
  .real { display: grid; gap: 12px } .again { margin-top: 16px } .wait { animation: rise .3s .25s var(--out) both } .why { animation: rise .35s .2s var(--out) both }
  @container (max-width: 760px) { .two { grid-template-columns: minmax(0, 1fr) } .program { min-width: 0 } }
</style>
