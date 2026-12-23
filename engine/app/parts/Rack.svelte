<script lang="ts">
  // The navigation beside a unit. It shows the units of one module, and one step up every module of the course,
  // so any unit can be reached without leaving the page.
  import { tick } from "svelte";
  import type { CourseSummary, UnitSummary } from "../api.ts";
  import { complete, doneIn, homeOf, partOf, partsOf, passed, skippedIn } from "../course.ts";
  import Glyph from "./Glyph.svelte";
  import Meter from "./Meter.svelte";
  let { course, unit }: { course: CourseSummary; unit: string } = $props();

  let shown = $state<string | null>(); // the module on show. Nothing: the one with the open unit. Null: all modules.
  let box = $state<HTMLElement>();
  $effect(() => { void unit; shown = undefined; });
  const module = $derived(shown === null ? undefined : course.modules.find(m => m.id === shown) ?? homeOf(course, unit));
  const part = $derived(module && partOf(course, module));
  const count = (m: { units: UnitSummary[] }) => `${doneIn(m.units)} of ${m.units.length} finished${skippedIn(m.units) ? `, ${skippedIn(m.units)} skipped` : ""}`;

  async function show(what: string | null) {
    const from = module?.id;
    shown = what;
    await tick();
    (box?.querySelector<HTMLElement>(what === null ? `[data-module="${from}"]` : ".up"))?.focus();
  }
  // keeps the open unit in view when the list is longer than the screen
  $effect(() => { void unit; if (module) tick().then(() => box?.querySelector("[aria-current=page]")?.scrollIntoView({ block: "nearest" })); });
</script>

<nav class="rack" aria-label="Units and modules" bind:this={box}>
  {#if module && part}
    <div class="deeper">
      {#if course.modules.length > 1}<button class="up" onclick={() => show(null)}><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M7.5 2 3.5 6l4 4" /></svg>All modules</button>{/if}
      <header style:--cord={part.cord}>
        {#if part.title}<p class="part"><i></i>{part.title}</p>{/if}
        <h2>{module.title}</h2>
        <p class="count" style:--lit="var(--cord)" style:--unlit="#ffffff1f"><Meter value={doneIn(module.units)} total={module.units.length} label={count(module)} /><span aria-hidden="true">{doneIn(module.units)}/{module.units.length}</span></p>
      </header>
      <ol style:--cord={part.cord}>
        {#each module.units as u, i (u.id)}
          {const state = $derived(u.check !== "passed" ? "held" : u.status ?? "new")}
          <li class={state}>
            {#if passed(u) && i < module.units.length - 1}<svg class="cord" viewBox="0 0 24 100" preserveAspectRatio="none" aria-hidden="true">{#if u.status === "skipped"}<path class="dots" d="M12 0C1 30 1 70 12 100" />{:else}<path class="edge" pathLength="1" d="M12 0C1 30 1 70 12 100" /><path class="core" pathLength="1" d="M12 0C1 30 1 70 12 100" />{/if}</svg>{/if}
            <a href="#/{course.id}/unit/{u.id}" aria-current={u.id === unit ? "page" : undefined}>
              <span class={["jack", { plug: passed(u) || passed(module.units[i - 1]), tick: u.status === "done" }]}>{#if u.status === "done"}<svg viewBox="0 0 14 14" aria-hidden="true"><path d="m3.8 7.3 2.2 2.3 4.2-4.9" /></svg>{/if}</span>
              <span class="name">{u.title}<span class="hidden">, {u.label}, {{ done: "finished", review: "set aside", skipped: "skipped", started: "started", new: "new", held: "held back" }[state]}</span></span>
              <Glyph type={u.type} size={16} />
            </a>
          </li>
        {/each}
      </ol>
    </div>
  {:else}
    <div class="higher">
      {#each partsOf(course) as p}
        <section style:--cord={p.cord}>
          {#if p.title}<p class="part"><i></i>{p.title}</p>{/if}
          <ul>
            {#each p.modules as m (m.id)}
                            <li><button data-module={m.id} class={{ here: m.units.some(u => u.id === unit) }} onclick={() => show(m.id)}><span class="name">{m.title}</span><span class={["tally", { full: complete(m.units) }]}><span aria-hidden="true">{doneIn(m.units)}/{m.units.length}</span><span class="hidden">, {count(m)}</span></span></button></li>
            {/each}
          </ul>
        </section>
      {/each}
      <p class="map"><a href="#/{course.id}">Open the course map</a></p>
    </div>
  {/if}
</nav>

<style>
  .rack { --foc: #8ab8ff; color: var(--rink); padding: 14px 12px 24px; font-size: 15px; overflow: hidden auto; scrollbar-width: thin; scrollbar-color: #566064 transparent }
  .deeper { animation: in .26s var(--out) } .higher { --from: -18px; animation: in .26s var(--out) } @keyframes in { from { opacity: 0; translate: var(--from, 18px) 0 } }
  .up { display: flex; align-items: center; gap: 8px; min-height: 36px; margin-bottom: 8px; padding: 0 12px 0 8px; border: 0; border-radius: 7px; background: none; color: var(--rmut); font-weight: 560 } .up:hover { background: var(--rack2); color: var(--rink) } .up svg { width: 12px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round }
  header { padding: 4px 8px 14px; border-bottom: 1px solid var(--rline); margin-bottom: 10px }
  .part { display: flex; align-items: center; gap: 8px; color: var(--rmut); font: 560 13px/1.3 var(--f) } .part i { width: 10px; height: 10px; border-radius: 50%; background: var(--cord) }
  h2 { font-size: 20px; margin: 5px 0 11px } .count { display: flex; align-items: center; gap: 10px; font: 500 12px/1 var(--fm); font-stretch: 85%; color: var(--rmut) }
  li { position: relative } ol a, .higher button { display: flex; align-items: flex-start; gap: 10px; width: 100%; min-height: 40px; padding: 9px 10px 9px 8px; border: 0; border-radius: 8px; background: none; color: #d3d9da; text-decoration: none; text-align: left; line-height: 1.38 }
  ol a:hover, .higher button:hover { background: var(--rack2); color: #fff } .name { flex: 1 } a :global(.glyph) { margin-top: 2px; color: #7f8a8e }
  [aria-current], .higher .here { background: var(--rack2); color: #fff; font-weight: 620; box-shadow: inset 0 1px #ffffff17, 0 1px 3px #0007 } a[aria-current] :global(.glyph) { color: #fff }
  .jack { position: relative; z-index: 1; flex: none; width: 24px; height: 24px; margin-top: -1px; border-radius: 50%; background: radial-gradient(circle, #050607 0 4.4px, #24292b 5px 5.4px, #59656a 6px 8.4px, #363f43 9px 11px, #0000 11.6px) }
  /* a finished unit carries a tick; a cable that only arrives from the unit before is a small plug */
  .plug::after { content: ""; position: absolute; inset: 8px; border-radius: 50%; background: var(--cord); box-shadow: 0 0 0 1.5px #0b0d0e; animation: plug .3s .45s var(--snap) both } @keyframes plug { from { scale: 0 } }
  .tick::after { inset: 4px } .tick svg { position: absolute; z-index: 1; inset: 4px; width: 16px; fill: none; stroke: #14181a; stroke-width: 2.1; stroke-linecap: round; stroke-linejoin: round }
  [aria-current] .jack { box-shadow: 0 0 0 2.5px var(--own) } .review .jack { box-shadow: 0 0 0 2.5px #62a0ff } .held .jack { box-shadow: 0 0 0 2.5px #ff8a72 }
  .started .jack:not(.plug) { background: radial-gradient(circle, #ff8a50 0 3px, #050607 4px 4.6px, #59656a 6px 8.4px, #363f43 9px 11px, #0000 11.6px) }
  .cord { position: absolute; z-index: 1; left: 8px; top: 20px; width: 24px; height: 100%; overflow: visible; pointer-events: none } .cord path { fill: none; stroke-linecap: round; vector-effect: non-scaling-stroke; stroke-dasharray: 1; animation: draw .6s var(--out) both } .edge { stroke: #0b0d0e; stroke-width: 7 } .core { stroke: var(--cord); stroke-width: 4 } .cord .dots { stroke: var(--cord); stroke-width: 4; stroke-dasharray: .1 7; animation: none } .skipped .name { opacity: .7 } @keyframes draw { from { stroke-dashoffset: 1 } }
  .higher section + section { margin-top: 18px } .higher .part { padding: 6px 8px } .tally { font: 500 12px/1.7 var(--fm); font-stretch: 85%; color: var(--rmut) } .full { color: var(--cord) }
  .map { margin-top: 18px; padding-inline: 8px } .map a { color: #a9caff }
</style>
