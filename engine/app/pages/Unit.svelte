<script lang="ts">
  import { tick, type Component } from "svelte";
  import { api, lines, type CourseSummary, type ScreenProps, type UnitPage } from "../api.ts";
  import { homeOf, partOf, unitsOf } from "../course.ts";
  import Glyph from "../parts/Glyph.svelte";
  import Notice from "../parts/Notice.svelte";
  import Patch from "../parts/Patch.svelte";
  import Markdown from "../parts/Markdown.svelte";
  import Reset from "../parts/Reset.svelte";
  import Skip from "../parts/Skip.svelte";

  // Each unit type brings its own screen. One that needs more than a column of text says so with "export const wide = true".
  const screens = import.meta.glob<{ default: Component<ScreenProps>; wide?: boolean }>("../../../units/*/Screen.svelte", { eager: true });
  let { course, id, refresh, onready }: { course: CourseSummary; id: string; refresh: () => Promise<void>; onready?: () => void } = $props();

  let unit = $state.raw<UnitPage>();
  let fault = $state(""), missing = $state("");
  const units = $derived(unitsOf(course)), summary = $derived(units.find(u => u.id === id)), home = $derived(homeOf(course, id)), part = $derived(home && partOf(course, home));
  const at = $derived(units.findIndex(u => u.id === id)), before = $derived(units[at - 1]), after = $derived(units[at + 1]);
  const base = $derived(`courses/${course.id}/units/${id}`);
  const screen = $derived(unit && screens[`../../../units/${unit.type}/Screen.svelte`]), Screen = $derived(screen?.default);
  const over = $derived(["done", "review", "skipped"].includes(unit?.status ?? ""));

  async function reload() { try { unit = await api<UnitPage>(base); } catch (e) { missing = (e as Error).message; } }
  $effect(() => { void id; reload().then(tick).then(() => onready?.()); });

  // A reset waits for what is still being saved, and then the screen is built again from the start.
  let open = $state(true), touched = $state(false);
  const waiting = new Set<Promise<unknown>>();
  function track<T>(sent: Promise<T>) {
    waiting.add(sent);
    sent.finally(() => waiting.delete(sent)).catch(() => {});
    return sent;
  }
  const send = (path: string, body: unknown, method?: string) => track(api(`${base}/${path}`, body, method, unit?.version));
  async function shut() {
    open = false;
    await tick();
    do { await Promise.allSettled(waiting); await new Promise(r => setTimeout(r)); } while (waiting.size);
  }
  async function anew() { touched = false; await Promise.all([reload(), refresh()]); open = true; }
  function touch() { if (!touched) { touched = true; refresh(); } }

  const act: ScreenProps["act"] = async (action, input = {}) => {
    fault = "";
    try {
      const { result, status, used } = await send(action, input);
      if (used) touch();
      if (unit && status !== unit.status) { unit = { ...unit, status }; refresh(); }
      return result;
    } catch (e) { fault = (e as Error).message; }
  };
  async function skip(on: boolean) {
    fault = "";
    try { const { status } = await send("skip", { skip: on }); if (unit) unit = { ...unit, status }; await refresh(); } catch (e) { fault = (e as Error).message; }
  }
  const live: ScreenProps["live"] = async (name, input, each) => {
    fault = "";
    try { await track(lines(`${base}/live/${name}`, input, each, unit?.version)); } catch (e) { fault = (e as Error).message; }
  };
  let saved: Promise<unknown> = Promise.resolve(); // one after the other, so that an older version never arrives last
  const saveDraft: ScreenProps["saveDraft"] = async files => {
    try { await (saved = track(saved.catch(() => {}).then(() => send("draft", { files }, "PUT")))); if (files) touch(); if (fault.startsWith("Your code")) fault = ""; } catch (e) { fault = `Your code could not be saved. ${(e as Error).message}`; }
  };
</script>

<div class="sheet">
  <Notice {course} urgent />
  <article class={["panel", { broad: screen?.wide }]} data-unit={id} data-type={unit?.type} data-status={unit?.status ?? "new"}>
    {#if missing}<h1>This unit could not be opened</h1><p class="gap">{missing}</p>
    {:else if unit}
      <header>
        <div class="top"><p class="path">
          {#if home}<a href="#/{course.id}/module/{home.id}">{home.title}</a><svg viewBox="0 0 8 12" aria-hidden="true"><path d="m2 2 4 4-4 4" /></svg>{/if}
          <span><Glyph type={unit.type} size={16} />{unit.label}{unit.status === "skipped" ? ", skipped" : unit.optional ? ", optional" : ""}</span>
        </p>
        <div class="also">{#if unit.optional && unit.status !== "done" && unit.status !== "review"}<Skip skipped={unit.status === "skipped"} onskip={skip} />{/if}
        {#if summary && unit.status !== "skipped"}<Reset {course} kind="unit" name={unit.title} units={[summary]} used={touched || summary.used} before={shut} after={anew} />{/if}</div></div>
        <h1>{unit.title}</h1>
      </header>
      {#if unit.missing}<div class="slip alert lacks"><h2>{unit.missing.title}</h2><Markdown text={unit.missing.detail} /><p>This unit needs it{#if unit.optional}, and can be skipped{/if}. <a href="#/{course.id}/checks">Open Setup and checks</a></p></div>{/if}
      {#if unit.check.state !== "passed"}
        <div class="gap md">
          {#if unit.check.state === "failed"}
            <p>This unit is held back because it failed the course check. The mistake is in the course, not in anything you did.</p>
            <ul>{#each unit.check.results?.filter(r => !r.ok) ?? [] as r}<li>{r.what}. {r.detail}</li>{/each}</ul>
          {:else}<p>This unit changed since it was last checked, so it is closed until the course check has confirmed it.</p>{/if}
          <p><a class="button main" href="#/{course.id}/checks">Open Setup and checks</a></p>
        </div>
      {:else if Screen}
        <div class="body">{#if open}<Screen {unit} language={course.language} {act} {live} {saveDraft} {reload} />{/if}</div>
      {/if}
      {#if fault}<div class="slip alert fault" role="alert">{fault}{#if !fault.startsWith("This unit was updated")}<br>This is a problem with the app, not with your answer.{/if}</div>{/if}
    {/if}
  </article>
</div>
<nav class={["turn", { over }]} aria-label="Previous and next unit">
  {#if before}<a class="back" href="#/{course.id}/unit/{before.id}"><svg viewBox="0 0 14 14" aria-hidden="true"><path d="M12 7H3M6.500 3 2.500 7l4 4" /></svg><span><small>Previous</small>{before.title}</span></a>{:else}<span></span>{/if}
  <p role="status">{#if over}<i class={unit?.status}></i>{{ done: "Finished", review: "Set aside for review", skipped: "Skipped" }[unit?.status as string]}{/if}</p>
  {#if after}<Patch done={over} skipped={unit?.status === "skipped"} cord={part?.cord ?? "var(--own)"} />{/if}
  {#if after}<a class={["button", { main: over }]} href="#/{course.id}/unit/{after.id}"><span class="long">Next: {after.title}</span></a>
  {:else}<a class={["button", { main: over }]} href="#/{course.id}">Course map</a>{/if}
</nav>

<style>
  .sheet { min-height: calc(100vh - var(--top) - 72px); background: var(--pn); padding: 30px clamp(18px, 3vw, 48px) 48px; view-transition-name: work }
  article.panel { background: none; box-shadow: none; padding: 0; border-radius: 0; max-width: 800px; margin-inline: auto; container-type: inline-size } article.broad { max-width: 1480px }
  .top { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 0 16px; min-height: 36px } .path { display: flex; align-items: center; gap: 9px; font-size: 15px; color: var(--mut) } .path a { color: inherit; padding-block: 1px; text-underline-offset: 3px } .path svg { width: 7px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round } .path span { display: inline-flex; align-items: center; gap: 7px }
  .also { display: flex; flex-wrap: wrap; align-items: center; margin-left: auto } .lacks { display: grid; gap: 8px; margin-top: 20px } .lacks h2 { font-size: 18px }
  .body { margin-top: 20px } .fault { margin-top: 20px; position: sticky; bottom: 88px; z-index: 4 }
  .turn { position: sticky; z-index: 5; bottom: 0; display: flex; align-items: center; gap: 18px; min-height: 72px; padding: 8px clamp(14px, 3vw, 48px); background: linear-gradient(var(--key), var(--pn2)); box-shadow: 0 -1px var(--line), 0 -8px 22px #0b10131a; view-transition-name: turn }
  .back { display: flex; align-items: center; gap: 12px; min-height: 44px; padding: 0 12px 0 4px; border-radius: 8px; color: var(--ink); text-decoration: none; font-size: 15px; line-height: 1.3; font-weight: 540 } .back:hover { background: light-dark(#0b10130f, #ffffff12) } .back svg { flex: none; width: 14px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round } .back span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap } small { display: block; font-size: 13px; font-weight: 400; color: var(--mut) }
  .turn > :first-child { margin-right: auto } .turn .button { flex: none } .turn p { display: flex; align-items: center; gap: 9px; font-weight: 620 } .turn p i { width: 12px; height: 12px; border-radius: 50%; background: #27b566; box-shadow: 0 0 10px #27b566aa; animation: lamp .5s both } @keyframes lamp { 0%, 40% { background: #4a5458; box-shadow: none } 20%, 60% { background: #27b566 } } .turn p .review { background: #4b8df5; animation: none } .turn p .skipped { background: none; box-shadow: inset 0 0 0 2px var(--mut); animation: none }
  .turn .button { max-width: 380px } .long { overflow: hidden; text-overflow: ellipsis }
  @media (max-width: 760px) { .turn { gap: 10px } .turn :global(svg[width]) { display: none } .back span { position: absolute; width: 1px; height: 1px; clip-path: inset(50%) } .back { position: relative; padding-right: 4px; min-width: 44px; justify-content: center } .turn .button { flex: 0 1 auto; min-width: 0; max-width: 58vw } .turn p { flex: none; max-width: 112px; line-height: 1.25 } .turn p i { flex: none } }
</style>
