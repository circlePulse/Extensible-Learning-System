<script lang="ts">
  import type { Component } from "svelte";
  import { api, type CourseSummary, type ScreenProps, type UnitPage } from "../api.ts";
  import Notice from "../parts/Notice.svelte";
  import Status from "../parts/Status.svelte";

  // each unit type brings its own screen
  const screens = import.meta.glob<{ default: Component<ScreenProps> }>("../../../units/*/Screen.svelte", { eager: true });
  let { course, id, refresh }: { course: CourseSummary; id: string; refresh: () => Promise<void> } = $props();

  let unit = $state.raw<UnitPage>();
  let fault = $state(""), missing = $state("");
  const units = $derived(course.modules.flatMap(m => m.units));
  const home = $derived(course.modules.find(m => m.units.some(u => u.id === id)));
  const at = $derived(units.findIndex(u => u.id === id));
  const base = $derived(`courses/${course.id}/units/${id}`);
  const Screen = $derived(unit && screens[`../../../units/${unit.type}/Screen.svelte`].default);

  async function reload() { try { unit = await api<UnitPage>(base); } catch (e) { missing = (e as Error).message; } }
  $effect(() => { void id; reload(); });

  const act: ScreenProps["act"] = async (action, input = {}) => {
    fault = "";
    try {
      const { result, status } = await api(`${base}/${action}`, input);
      if (unit && status !== unit.status) { unit = { ...unit, status }; refresh(); }
      return result;
    } catch (e) { fault = (e as Error).message; }
  };
  const saveDraft: ScreenProps["saveDraft"] = async files => {
    try { await api(`${base}/draft`, { files }, "PUT"); if (fault.startsWith("Your code")) fault = ""; } catch (e) { fault = `Your code could not be saved. ${(e as Error).message}`; }
  };
</script>

<Notice {course} />
<div class="split">
  <nav class="rail" aria-label="Units in this module">
    <h2>{home?.title}</h2>
    <ol>
      {#each home?.units ?? [] as u}
        <li><a href="#/{course.id}/unit/{u.id}" aria-current={u.id === id ? "page" : undefined}><Status unit={u} short /><span>{u.title}<small>{u.label}</small></span></a></li>
      {/each}
    </ol>
  </nav>
  <div>
    <article class="panel" data-unit={id} data-type={unit?.type} data-status={unit?.status ?? "new"}>
      {#if missing}<h1>This unit could not be opened</h1><p class="gap">{missing}</p>
      {:else if unit}
        <p class="kind">{unit.label}</p>
        <h1>{unit.title}</h1>
        {#if unit.check.state !== "passed"}
          <div class="gap md">
            {#if unit.check.state === "failed"}
              <p>This unit is held back because it failed the course check. The mistake is in the course, not in anything you did.</p>
              <ul>{#each unit.check.results?.filter(r => !r.ok) ?? [] as r}<li>{r.what}. {r.detail}</li>{/each}</ul>
            {:else}<p>This unit changed since it was last checked, so it is closed until the course check has confirmed it.</p>{/if}
            <p><a class="button main" href="#/{course.id}/checks">Open Setup and checks</a></p>
          </div>
        {:else if Screen}
          <div class="body"><Screen {unit} language={course.language} {act} {saveDraft} {reload} /></div>
        {/if}
        {#if fault}<div class="lcd fault" role="alert">{fault}<br>This is a problem with the app, not with your answer.</div>{/if}
      {/if}
    </article>
    <div class="turn">
      {#if at > 0}<a class="button" href="#/{course.id}/unit/{units[at - 1].id}">Previous</a>{:else}<span></span>{/if}
      <span role="status">{unit?.status === "done" ? "Finished" : unit?.status === "review" ? "Set aside for review" : ""}</span>
      {#if at < units.length - 1}<a class={["button", { main: unit?.status === "done" || unit?.status === "review" }]} href="#/{course.id}/unit/{units[at + 1].id}">Next: {units[at + 1].title}</a>
      {:else}<a class="button" href="#/{course.id}">All units</a>{/if}
    </div>
  </div>
</div>

<style>
  .split { display: grid; grid-template-columns: 232px minmax(0, 1fr); gap: 28px; align-items: start }
  .rail { position: sticky; top: 20px; max-height: calc(100vh - 40px); overflow: auto } .rail h2 { font-size: 19px; margin-bottom: 10px }
  .rail a { display: flex; gap: 11px; align-items: baseline; padding: 7px 10px; border-radius: 6px; color: inherit; text-decoration: none; font-size: 16px; line-height: 1.3 }
  .rail a:hover { background: #d3d7cf } .rail [aria-current] { background: var(--pn); font-weight: 600; box-shadow: 0 2px 0 #8d938c }
  .rail small { display: block; font-size: 14px; font-weight: 400; color: var(--mut) }
  .body { margin-top: 18px } .fault { margin-top: 20px }
  .turn { display: flex; justify-content: space-between; align-items: center; gap: 12px 20px; flex-wrap: wrap; margin-top: 26px; font-weight: 600 }
  .turn .button { white-space: normal; min-height: 44px; padding-block: 8px }
  @media (max-width: 1080px) { .split { grid-template-columns: minmax(0, 1fr) } .rail { display: none } }
</style>
