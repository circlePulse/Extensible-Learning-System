<script lang="ts">
  // Everything that resets have set aside in this course, newest first. The only place to bring back work from a reset that was not just made.
  import { tick } from "svelte";
  import { api, type CourseSummary } from "../api.ts";
  import { homeOf, unitsOf } from "../course.ts";
  import { when } from "../when.ts";
  let { course, changed }: { course: CourseSummary; changed: () => Promise<void> } = $props();

  const few = 5;
  let all = $state(false), busy = $state(false), said = $state(""), fault = $state(""), message = $state<HTMLElement>();
  const rows = $derived(course.resets.map(r => {
    const units = unitsOf(course).filter(u => r.units.includes(u.id)), homes = new Set(units.map(u => homeOf(course, u.id)!)), n = r.units.length;
    const name = n > 1 ? `${n} units${homes.size > 1 ? ` in ${homes.size} modules` : homes.size ? ` in “${[...homes][0].title}”` : ""}` : units[0] ? `“${units[0].title}”` : "A unit that is no longer in this course";
    return { at: r.at, name, units, gone: n - units.length };
  }));

  async function back(at: string, name: string, units?: string[]) {
    busy = true; fault = ""; said = "";
    try {
      const had = course.resets.length, whole = !units || course.resets.find(r => r.at === at)?.units.length === 1;
      await api(`courses/${course.id}/put-back`, { at, units });
      await changed();
      // a new entry in the list is what was there until now
      said = `Your earlier work is back: ${name}.${course.resets.length > had - +whole ? " What you had there until now is in this list instead." : ""}`;
    } catch (e) { fault = (e as Error).message; }
    busy = false;
    await tick();
    message?.focus(); // the button that was pressed may be gone
  }
</script>

{#if rows.length || said}
  <section class="panel" data-resets>
    <h2>Work from before a reset</h2>
    <p class="gap md">When you reset something, what you had is kept here. If there is newer work when you put it back, the two change places.</p>
    {#if said || fault}<p class={["slip", "gap", fault ? "alert" : "good"]} role={fault ? "alert" : "status"} tabindex="-1" bind:this={message}>{fault || said}</p>{/if}
    {#if rows.length}
      <ul class="plain gap">
        {#each all ? rows : rows.slice(0, few) as r (r.at)}
          <li>
            <span><b>{r.name}</b><br><span class="small">Reset on {when(r.at)}</span></span>
            <button class="button" disabled={busy} aria-label="Put back {r.name}, reset on {when(r.at)}" onclick={() => back(r.at, r.name)}>Put back</button>
            {#if r.units.length + r.gone > 1}
              <details>
                <summary>Put back only one</summary>
                <ul class="plain">{#each r.units as u (u.id)}<li><span>{u.title}</span><button class="link" disabled={busy} aria-label="Put back “{u.title}”" onclick={() => back(r.at, `“${u.title}”`, [u.id])}>Put back</button></li>{/each}</ul>
                {#if r.gone}<p class="small">{r.gone} more {r.gone === 1 ? "is" : "are"} no longer in this course.</p>{/if}
              </details>
            {/if}
          </li>
        {/each}
      </ul>
      {#if rows.length > few}<p><button class="link" aria-expanded={all} onclick={() => { all = !all; }}>{all ? "Show fewer" : `Show all ${rows.length}`}</button></p>{/if}
    {/if}
  </section>
{/if}

<style>
  li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 24px } section > ul > li { padding: 12px 0 } li > span { flex: 1 1 260px; overflow-wrap: anywhere } .small { margin: 0 }
  details { flex: 1 0 100%; font-size: 16px } summary { width: fit-content; padding: 4px 0; color: var(--mut); cursor: pointer } details ul { max-width: 640px; padding-left: 18px } details li { padding: 0; flex-wrap: nowrap } details li:last-child { border: 0 } details li > span { flex: 1 1 auto } .link { flex: none } details .small { padding: 8px 0 0 18px }
  .slip:focus { outline: none }
</style>
