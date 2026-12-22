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
    <div class="options" role="group" aria-labelledby="ask-{question.id}">
      {#each question.options as o (o.at)}
        {const v = $derived(verdict(o.at))}
        <div>
          <button data-option={o.text} class={{ right: v?.correct, wrong: v && !v.correct && chosen(o.at), picked: !shown && chosen(o.at) }} aria-pressed={chosen(o.at)} disabled={!!shown || busy}
            onclick={() => question.kind === "choice" && question.many ? toggle(o.at) : send({ options: [o.at] })}>
            <i class={question.many ? "box" : "lamp"}>{question.many && chosen(o.at) ? "✓" : ""}</i><span><Markdown inline text={o.text} /></span>
            {#if v && (v.correct || chosen(o.at))}<b>{v.correct ? chosen(o.at) ? "Right" : "Right answer" : "Not this one"}</b>{/if}
          </button>
          {#if v && (v.correct || chosen(o.at))}<div class="because"><Markdown text={v.why} /></div>{/if}
        </div>
      {/each}
    </div>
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
  .ask { font-weight: 620; max-width: 64ch; margin-bottom: 14px }
  .options { display: grid; gap: 11px; margin-bottom: 14px }
  .options button { display: flex; gap: 14px; align-items: center; width: 100%; min-height: 52px; padding: 9px 18px; text-align: left; border: 1px solid var(--edge); border-radius: 8px; background: linear-gradient(var(--key), var(--key2)); box-shadow: 0 3px 0 var(--edge); font-weight: 520; transition: transform .1s var(--out), box-shadow .1s var(--out), opacity .3s }
  .options button:hover:not(:disabled) .lamp { background: #ff5f1f80 }
  .options button:active:not(:disabled), .options .picked, .options button:disabled { transform: translateY(3px); box-shadow: 0 0 0 var(--edge) }
  .options button:disabled:not(.right, .wrong) { opacity: .62 } .options button b { margin-left: auto; font-size: 14px; font-weight: 620; white-space: nowrap }
  .lamp { flex: none; width: 13px; height: 13px; border-radius: 50%; background: light-dark(#0b10132e, #ffffff2b); box-shadow: inset 0 1px 2px #0006; transition: background .15s }
  .options .right { border-color: #27b566; box-shadow: 0 0 0 2px #27b566 } .right b { color: var(--ok) } .right .lamp { background: #27b566; box-shadow: inset 0 1px #fff8, 0 0 9px #27b566 }
  .options .wrong { border-color: var(--err); box-shadow: 0 0 0 2px var(--err); animation: refuse .34s } .wrong b { color: var(--err) } .wrong .lamp { background: var(--err); box-shadow: inset 0 1px #fff6 } @keyframes refuse { 20% { translate: -7px 0 } 45% { translate: 6px 0 } 70% { translate: -3px 0 } }
  .box { flex: none; width: 23px; height: 23px; display: grid; place-items: center; border-radius: 5px; background: var(--code); color: var(--glow); font: 560 14px/1 var(--fm); box-shadow: inset 0 2px 3px #000 }
  .because { padding: 11px 18px 5px 45px; font-size: 16px; color: var(--mut); max-width: 68ch; animation: rise .3s .1s var(--out) both }
  .result:empty { display: none }
  .result { display: flex; gap: 10px 20px; align-items: center; flex-wrap: wrap; min-height: 28px } .result p { max-width: 64ch }
</style>
