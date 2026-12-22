<script lang="ts">
  import type { Answer, Grade, QuestionView } from "../../questions.ts";
  import Connect from "./Connect.svelte";
  import Markdown from "./Markdown.svelte";
  // "again" lets the learner clear the answer and have another go
  let { question, answered, onanswer, again = false }: { question: QuestionView; answered?: { answer: Answer; grade: Grade }; onanswer: (a: Answer) => Promise<Grade | undefined>; again?: boolean } = $props();

  let local = $state<{ answer: Answer; grade: Grade } | null>();
  let picked = $state<number[]>([]);
  let busy = $state(false);
  const shown = $derived(local === undefined ? answered : local ?? undefined);

  async function send(answer: Omit<Answer, "question">) {
    if (busy) return;
    busy = true;
    const full = { question: question.id, ...answer }, grade = await onanswer(full);
    busy = false;
    if (grade) local = { answer: full, grade };
  }
  const chosen = (at: number) => shown ? !!shown.answer.options?.includes(at) : picked.includes(at);
  const verdict = (at: number) => shown?.grade.options?.find(o => o.at === at);
  const toggle = (at: number) => { picked = picked.includes(at) ? picked.filter(p => p !== at) : [...picked, at]; };
</script>

<div class="question" data-question={question.id} data-correct={shown?.grade.correct}>
  <div class="ask" id="ask-{question.id}"><Markdown text={question.ask} /></div>
  {#if question.kind === "choice"}
    {#if question.many}<p class="small">Choose every answer that is right.</p>{/if}
    <ul class="options" role="group" aria-labelledby="ask-{question.id}">
      {#each question.options as o (o.at)}
        {const v = $derived(verdict(o.at))}
        <li>
          <button data-option={o.text} class={{ right: v?.correct, wrong: v && !v.correct && chosen(o.at), picked: !shown && chosen(o.at) }} aria-pressed={chosen(o.at)} disabled={!!shown || busy}
            onclick={() => question.kind === "choice" && question.many ? toggle(o.at) : send({ options: [o.at] })}>
            {#if question.many}<i class="box">{chosen(o.at) ? "✓" : ""}</i>{/if}<span><Markdown inline text={o.text} /></span>
            {#if v && (v.correct || chosen(o.at))}<b>{v.correct ? chosen(o.at) ? "Right" : "Right answer" : "Not this one"}</b>{/if}
          </button>
          {#if v && (v.correct || chosen(o.at))}<div class="because"><Markdown text={v.why} /></div>{/if}
        </li>
      {/each}
    </ul>
    {#if question.many && !shown}<p><button class="button" disabled={!picked.length || busy} onclick={() => send({ options: picked })}>Check answer</button></p>{/if}
  {:else}
    <Connect {question} {shown} {busy} onanswer={pairs => send({ pairs })} />
  {/if}
  <div class="result" role="status">
    {#if shown}
      <p><b class={shown.grade.correct ? "yes" : "no"}>{shown.grade.correct ? "Right." : "Not quite."}</b>
        {#if shown.grade.why}<Markdown inline text={shown.grade.why} />{/if}</p>
      {#if again && !shown.grade.correct}<button class="button" onclick={() => { local = null; picked = []; }}>Try again</button>{/if}
    {/if}
  </div>
</div>

<style>
  .ask { font-weight: 600; max-width: 64ch; margin-bottom: 12px }
  .options { display: grid; gap: 10px; margin-bottom: 12px }
  .options button { display: flex; gap: 12px; align-items: center; width: 100%; min-height: 50px; padding: 8px 16px; text-align: left; border: 1px solid #9ba199; border-radius: 6px; background: #f6f7f2; box-shadow: 0 3px 0 #9ba199; font-weight: 500; transition: transform .08s, box-shadow .08s }
  .options button:active:not(:disabled), .options .picked { transform: translateY(3px); box-shadow: 0 0 0 #9ba199 }
  .options button:disabled { cursor: default }
  .options button b { margin-left: auto; font-size: 14px; white-space: nowrap }
  .options .right { border-color: var(--ok); box-shadow: inset 0 0 0 2px var(--ok) } .right b { color: var(--ok) }
  .options .wrong { border-color: var(--err); box-shadow: inset 0 0 0 2px var(--err) } .wrong b { color: var(--err) }
  .box { flex: none; width: 22px; height: 22px; display: grid; place-items: center; border-radius: 4px; background: #1e2321; color: #d9efb0; font: 500 15px/1 var(--fm) }
  .because { padding: 8px 16px 4px; font-size: 16px; color: var(--mut); max-width: 64ch }
  .result:empty { display: none }
  .result { display: flex; gap: 10px 20px; align-items: center; flex-wrap: wrap; min-height: 28px } .result p { max-width: 64ch }
</style>
