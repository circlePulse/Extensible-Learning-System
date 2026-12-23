<script lang="ts">
  // Starts a unit, a module or the course afresh. Right after that the same button undoes it, until something new is done or the page is left.
  // Later on, the Progress page (Resets.svelte) brings the work back.
  import { tick } from "svelte";
  import { api, type CourseSummary, type UnitSummary } from "../api.ts";
  import { doneIn } from "../course.ts";
  type Props = {
    course: CourseSummary; kind: "unit" | "module" | "course"; name: string; units: UnitSummary[]; used?: boolean;
    before?: () => Promise<void>; // whatever has to be saved or closed first
    after: () => Promise<void>;
  };
  let { course, kind, name, units, used = units.some(u => u.used), before, after }: Props = $props();

  const id = $props.id();
  // the whole course includes units that are no longer part of it
  const only = $derived(kind === "course" ? undefined : units.map(u => u.id));
  const held = $derived(units.filter(u => u.used)), done = $derived(doneIn(held));
  let button = $state<HTMLButtonElement>(), just = $state(""); // the time of the reset that was made here
  const undo = $derived(!used && course.resets.some(r => r.at === just));
  let asking = $state(false), busy = $state(false), said = $state(""), fault = $state("");

  const count = (n: number) => `${n} ${n === 1 ? "unit" : "units"}`;
  async function run(path: "reset" | "put-back", body: object, then: string) {
    busy = true; fault = ""; said = "";
    try {
      await before?.();
      const { at } = await api<{ at?: string }>(`courses/${course.id}/${path}`, body);
      just = at ?? ""; said = then; asking = false;
    } catch (e) { fault = (e as Error).message; }
    await after();
    busy = false;
    await tick();
    if (!asking) button?.focus(); // it was switched off for a moment, which takes the focus away
  }
  const reset = () => run("reset", { units: only }, `${kind === "unit" ? "Unit" : kind === "module" ? "Module" : "Course"} reset`);
  const back = () => run("put-back", { at: just, units: only }, "Your earlier work is back");
</script>

{#if used || undo}
  <div class="reset" data-reset={kind}>
    <p role="status">{#if fault && !asking}<span class="bad">{fault}</span>{:else if undo || !just}{said}{/if}</p>
    <button bind:this={button} class={{ undo }} disabled={busy} aria-haspopup={used ? "dialog" : undefined} onclick={() => { if (used) { asking = true; fault = ""; } else back(); }}>
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8a5 5 0 1 0 1.600-3.700M3 2.500v3h3" /></svg>{used ? `Reset ${kind}` : "Undo reset"}
    </button>
  </div>
{/if}
{#if asking}
  <dialog aria-labelledby="{id}-title" aria-describedby="{id}-what" {@attach d => { d.showModal(); }} onclose={() => { asking = false; }} onclick={e => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
    <div class="box">
      <h2 id="{id}-title">{kind === "course" ? "Reset the whole course?" : `Reset “${name}”?`}</h2>
      <div id="{id}-what">
        <p>{#if kind === "unit"}It starts fresh, as if you had never opened it.{:else}{count(held.length)} with work of yours{done ? `, ${done === held.length ? "all" : done} finished,` : ""} {held.length === 1 ? "starts" : "start"} fresh, as if you had never opened {held.length === 1 ? "it" : "them"}.{/if}
          Nothing is deleted: you can undo this right away, and later on the Progress page.</p>
        {#if units.some(u => u.folder)}<p>{kind === "unit" ? "Its project folder moves out of the way too, so close it" : "Project folders move out of the way too, so close them"} in your editor first.</p>{/if}
      </div>
      {#if fault}<p class="bad" role="alert">{fault}</p>{/if}
      <p class="row"><button class="button" onclick={e => e.currentTarget.closest("dialog")!.close()}>Keep my work</button><button class="button sure" disabled={busy} onclick={reset}>{busy ? "Resetting…" : `Reset ${kind}`}</button></p>
    </div>
  </dialog>
{/if}

<style>
  .reset { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; font-size: 15px; color: var(--quiet, var(--mut)) } .reset p:not(:empty) { margin-right: 12px }
  .reset button { display: inline-flex; align-items: center; gap: 8px; min-height: 36px; padding: 0 11px; border: 0; border-radius: 7px; background: none; color: inherit; font-weight: 560 } .reset button:hover:not(:disabled) { background: var(--over, light-dark(#0b10130f, #ffffff12)); color: var(--loud, var(--ink)) } .reset button:disabled { opacity: .5 }
  .reset .undo { color: var(--loud, var(--ink)); box-shadow: inset 0 0 0 1px var(--rim, var(--line)) }
  svg { width: 16px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; transition: rotate .35s var(--snap) } button:hover svg { rotate: -50deg } button:active svg { rotate: -360deg }
  .bad { color: var(--err) }
  dialog { width: min(500px, calc(100vw - 28px)); max-width: none; margin: auto; padding: 0; border: 0; border-radius: 12px; background: var(--pn); color: var(--ink); box-shadow: inset 0 1px var(--shine), 0 24px 70px #000a } dialog::backdrop { background: #0b1013a6 } dialog[open] { animation: rise .2s var(--out) }
  .box { display: grid; gap: 14px; padding: 24px 26px } h2 { overflow-wrap: anywhere } p + p { margin-top: 10px } .row { display: flex; flex-wrap: wrap; gap: 12px; margin: 6px 0 } .sure { color: var(--err) }
</style>
