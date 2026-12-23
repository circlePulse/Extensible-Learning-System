<script lang="ts">
  import { untrack } from "svelte";
  import type { ScreenProps } from "../../engine/app/api.ts";
  import Markdown from "../../engine/app/parts/Markdown.svelte";
  import Meter from "../../engine/app/parts/Meter.svelte";
  import Question from "../../engine/app/parts/Question.svelte";
  import type { Standing } from "../../engine/questions.ts";
  let { unit, act }: ScreenProps = $props();
  const { questions, needed, intro } = untrack(() => unit.view);
  let round = $state<number>(untrack(() => unit.view.round));
  let answered = $state<Record<string, Standing>>(untrack(() => ({ ...unit.view.answered })));
  const given = $derived(Object.keys(answered).length), score = $derived(Object.values(answered).filter(s => s.over?.how === "right" && !s.wrong.length).length);
  const open = $derived(Object.values(answered).some(s => !s.over));
  async function send(action: string, input: { question: string }) { const s = await act<Standing>(action, { ...input, round }); if (s) answered[input.question] = s; return s; }
</script>

{#if intro}<div class="intro"><Markdown text={intro} /></div>{/if}
{#key round}
  <ol class="quiz">{#each questions as q (q.id)}<li><Question question={q} standing={answered[q.id]} onsend={send} /></li>{/each}</ol>
{/key}
<div class="slip score" role="status">
  <Meter value={score} bad={given - score} total={questions.length} label="{score} right and {given - score} wrong on the first try, of {questions.length}" />
  {#if given < questions.length}{given} of {questions.length} answered. You need {needed} right on the first try to finish.
  {:else}<span>{score} of {questions.length} right on the first try. {score >= needed ? "That is enough to finish this quiz." : `You need ${needed}. ${open ? "Finish the questions you missed" : "Read the reasons above"}, then try another round.`}</span>
    <button class="button" onclick={() => { round++; answered = {}; }}>New round</button>{/if}
</div>

<style>
  .intro { margin-bottom: 22px } .quiz { display: grid; gap: 22px } .quiz > li { padding: 22px clamp(16px, 3vw, 26px); border-radius: 9px; background: var(--pn2); box-shadow: inset 0 2px 5px #0b101333, inset 0 0 0 1px #0b101314, 0 1px var(--shine) }
  .score { --each: 40px; margin-top: 24px; display: flex; justify-content: space-between; align-items: center; gap: 14px 20px; flex-wrap: wrap } .score :global(.meter) { flex: 1 0 100% }
</style>
