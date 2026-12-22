<script lang="ts">
  // A wrong answer is only said to be wrong. The right one is shown once the learner has found it, or asks to see it after a few tries.
  import { tick, untrack } from "svelte";
  import type { Answer, QuestionView, Standing } from "../../questions.ts";
  import Connect from "./Connect.svelte";
  import Markdown from "./Markdown.svelte";
  // "again" lets the learner answer once more after seeing the answer
  let { question, standing, onsend, again = false }: { question: QuestionView; standing?: Standing; onsend: (action: "answer" | "reveal", input: any) => Promise<Standing | undefined>; again?: boolean } = $props();

  let local = $state<Standing | null>(); // null: started afresh
  let go = $state(0), busy = $state(false), result = $state<HTMLElement>();
  const known = $derived(local === undefined ? standing : local ?? undefined);
  // before the first try there is nothing to say, also when the unit sends a standing without any tries
  const now = $derived(known?.over || known?.wrong.length ? known : undefined), over = $derived(now?.over), last = $derived(now?.wrong.at(-1));
  let picked = $state<number[]>(untrack(() => last?.options ?? []));
  const many = $derived(question.kind === "choice" && question.many);
  const same = $derived(!!last?.options && last.options.length === picked.length && last.options.every(o => picked.includes(o)));

  const right = (at: number) => !!over?.grade.options?.[at].correct;
  // an option that is known to be wrong. With several right answers, a wrong choice doesn't say which part of it was wrong.
  const missed = (at: number) => (over ? !right(at) : !many) && !!now?.wrong.some(w => w.options?.includes(at));

  async function send(action: "answer" | "reveal", input: Omit<Answer, "question"> = {}) {
    if (busy) return;
    busy = true;
    const next = await onsend(action, { question: question.id, ...input });
    busy = false;
    if (!next) return;
    local = next;
    if (action === "reveal") { await tick(); result?.focus(); } // the button that had the focus is gone
  }
  function press(at: number) {
    if (busy || over || missed(at)) return;
    if (many) picked = picked.includes(at) ? picked.filter(p => p !== at) : [...picked, at];
    else send("answer", { options: [at] });
  }
  const advice = $derived.by(() => {
    if (!now || over) return "";
    if (question.kind === "connect") { const { right, of } = now.close!; return `${right || "None"} of the ${of} cables ${right === 1 || !right ? "is" : "are"} in the right place.`; }
    if (many) return now.close!.right === now.close!.of ? "What you picked is right, but something is missing." : "Something you picked does not belong there.";
    return question.options.length - now.wrong.length === 1 ? "Only one answer is left. Can you say why it is the right one?" : "Try another one.";
  });
</script>

<div class="question" data-question={question.id} data-tries={now?.wrong.length ?? 0} data-over={over?.how} data-correct={now ? over?.how === "right" : undefined}>
  <div class="ask" id="ask-{question.id}"><Markdown text={question.ask} /></div>
  {#if question.kind === "choice"}
    {#if many}<p class="small">Choose every answer that is right.</p>{/if}
    <div class="options" role="group" aria-labelledby="ask-{question.id}">
      {#each question.options as o (o.at)}
        {const on = $derived(over ? right(o.at) && over.how === "right" : many ? picked.includes(o.at) : missed(o.at))}
        <div>
          <button data-option={o.text} class={{ right: right(o.at), wrong: missed(o.at), picked: on }} aria-pressed={on} aria-disabled={!!over || busy || missed(o.at)} onclick={() => press(o.at)}>
            <i class={many ? "box" : "lamp"}>{many && on ? "✓" : ""}</i><span><Markdown inline text={o.text} /></span>
            {#if right(o.at) || missed(o.at)}<b>{!right(o.at) ? "Not this one" : over?.how === "right" ? "Right" : "Right answer"}</b>{/if}
          </button>
          {#if over && (right(o.at) || missed(o.at))}<div class="because"><Markdown text={over.grade.options![o.at].why} /></div>{/if}
        </div>
      {/each}
    </div>
    {#if many && !over}<p class="send"><button class="button" disabled={!picked.length || same || busy} onclick={() => send("answer", { options: picked })}>Check answer</button></p>{/if}
  {:else}
    {#key go}<Connect {question} wrong={last?.pairs} {over} {busy} onanswer={pairs => send("answer", { pairs })} />{/key}
  {/if}
  <div class="result" role="status">
    {#if over}
      <p tabindex="-1" bind:this={result}>{#if over.how === "right"}<b class="yes">Right{now!.wrong.length ? `, on try ${now!.wrong.length + 1}` : ""}.</b>{#if !over.alone} You had seen the answer before.{/if}{:else}<b>This is the answer.</b>{/if}
        {#if over.grade.why}<Markdown inline text={over.grade.why} />{/if}</p>
      {#if again && over.how === "shown"}<button class="button" onclick={() => { local = null; picked = []; go++; }}>Try it yourself</button>{/if}
    {:else if now}
      <p><b class="no">Not quite.</b> {advice}</p>
      {#if now.may}<button class="button show" disabled={busy} onclick={() => send("reveal")}>Show me the answer</button>{/if}
    {/if}
  </div>
</div>

<style>
  .ask { font-weight: 620; max-width: 64ch; margin-bottom: 14px }
  .options { display: grid; gap: 11px; margin-bottom: 14px }
  .options button { display: flex; gap: 14px; align-items: center; width: 100%; min-height: 52px; padding: 9px 18px; text-align: left; border: 1px solid var(--edge); border-radius: 8px; background: linear-gradient(var(--key), var(--key2)); box-shadow: 0 3px 0 var(--edge); font-weight: 520; transition: transform .1s var(--out), box-shadow .1s var(--out), opacity .3s }
  .options button:hover:not([aria-disabled=true]) .lamp { background: #ff5f1f80 }
  .options button:active:not([aria-disabled=true]), .options .picked, .options button[aria-disabled=true] { transform: translateY(3px); box-shadow: 0 0 0 var(--edge) }
  .options button[aria-disabled=true] { cursor: default } [data-over] .options button:not(.right, .wrong) { opacity: .62 } .options button b { margin-left: auto; font-size: 14px; font-weight: 620; white-space: nowrap }
  .lamp { flex: none; width: 13px; height: 13px; border-radius: 50%; background: light-dark(#0b10132e, #ffffff2b); box-shadow: inset 0 1px 2px #0006; transition: background .15s }
  .options .right { border-color: #27b566; box-shadow: 0 0 0 2px #27b566 } .right b { color: var(--ok) } .right .lamp { background: #27b566; box-shadow: 0 0 9px #27b566 }
  .options .wrong { border-color: var(--err); box-shadow: 0 0 0 2px var(--err); animation: refuse .34s } .wrong b { color: var(--err) } .wrong .lamp { background: var(--err) } @keyframes refuse { 20% { translate: -7px 0 } 45% { translate: 6px 0 } 70% { translate: -3px 0 } }
  .box { flex: none; width: 23px; height: 23px; display: grid; place-items: center; border-radius: 5px; background: var(--code); color: var(--glow); font: 560 14px/1 var(--fm); box-shadow: inset 0 2px 3px #000 }
  .because { padding: 11px 18px 5px 45px; font-size: 16px; color: var(--mut); max-width: 68ch; animation: rise .3s .1s var(--out) both }
  .send { margin-bottom: 12px } .result p:focus { outline: 0 } .show { animation: rise .3s var(--out) both }
  .result { display: flex; gap: 10px 20px; align-items: center; flex-wrap: wrap; min-height: 47px } .result p { max-width: 64ch }
</style>
