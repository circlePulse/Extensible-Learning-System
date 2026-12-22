<script lang="ts">
  import { untrack } from "svelte";
  import type { ScreenProps } from "../../engine/app/api.ts";
  import Markdown from "../../engine/app/parts/Markdown.svelte";
  import Question from "../../engine/app/parts/Question.svelte";
  import type { Answer, Grade } from "../../engine/questions.ts";
  let { unit, act }: ScreenProps = $props();
  const { questions, needed, intro } = untrack(() => unit.view);
  let round = $state<number>(untrack(() => unit.view.round));
  let answered = $state<Record<string, { answer: Answer; grade: Grade }>>(untrack(() => ({ ...unit.view.answered })));
  const given = $derived(Object.keys(answered).length), score = $derived(Object.values(answered).filter(a => a.grade.correct).length);
  async function answer(a: Answer) { const grade = await act<Grade>("answer", { ...a, round }); if (grade) answered[a.question] = { answer: a, grade }; return grade; }
</script>

{#if intro}<div class="intro"><Markdown text={intro} /></div>{/if}
{#key round}
  <ol class="quiz">{#each questions as q (q.id)}<li><Question question={q} answered={answered[q.id]} onanswer={answer} /></li>{/each}</ol>
{/key}
<div class="lcd score" role="status">
  {#if given < questions.length}{given} of {questions.length} answered. You need {needed} right to finish.
  {:else}<span>{score} of {questions.length} right. {score >= needed ? "That is enough to finish this quiz." : `You need ${needed}. Read the reasons above, then try another round.`}</span>
    <button class="button" onclick={() => { round++; answered = {}; }}>New round</button>{/if}
</div>

<style>
  .intro { margin-bottom: 22px } .quiz { display: grid; gap: 34px; max-width: 800px; counter-reset: q } .quiz > li { padding-top: 22px; border-top: 1px solid var(--line) }
  .score { margin-top: 28px; max-width: 800px; display: flex; justify-content: space-between; align-items: center; gap: 12px 20px; flex-wrap: wrap }
</style>
