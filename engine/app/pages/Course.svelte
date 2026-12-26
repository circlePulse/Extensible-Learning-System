<script lang="ts">
  // The course map: the whole course as one rack. Each module is a faceplate that opens to show its units.
  import { tick, untrack } from "svelte";
  import { MediaQuery } from "svelte/reactivity";
  import type { CourseSummary } from "../api.ts";
  import { complete, doneIn, homeOf, nextUnit, partOf, partsOf, skippedIn, unitsOf } from "../course.ts";
  import Glyph from "../parts/Glyph.svelte";
  import Meter from "../parts/Meter.svelte";
  import Notice from "../parts/Notice.svelte";
  import Reset from "../parts/Reset.svelte";
  import Status from "../parts/Status.svelte";
  import Strip from "../parts/Strip.svelte";
  let { course, module, refresh }: { course: CourseSummary; module?: string; refresh: () => Promise<void> } = $props();

  const units = $derived(unitsOf(course)), done = $derived(doneIn(units)), next = $derived(nextUnit(course)), home = $derived(next && homeOf(course, next.id));
  // The title of a module keeps at least 320 pixels beside its row of jacks. In a narrow window the row stands below it.
  let wide = $state(0);
  const below = new MediaQuery("max-width: 1120px"), room = $derived(wide - (below.current ? 54 : 472));
  let open = $state<Record<string, boolean>>(untrack(() => { const first = module ?? (nextUnit(course) && homeOf(course, nextUnit(course)!.id)?.id) ?? course.modules[0].id; return { [first]: true }; }));
  // an address that names a module opens it and goes there
  $effect(() => { const id = module; if (id) { untrack(() => { open[id] = true; }); tick().then(() => { const e = document.getElementById(`module-${id}`); e?.scrollIntoView({ block: "start" }); e?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true }); }); } });
</script>

<Notice {course} />
<div class="case">
  <section class="plate top" style:--cord={home ? partOf(course, home).cord : "var(--ok)"}>
    <div class="who"><h1>{course.title}</h1><p>{course.summary}</p></div>
    <div class="lcd now">
      {#if next && home}
        <p>{next.id === course.last || done ? "Carry on with" : "Start with"}</p>
        <p class="title">{next.title}</p>
        <p>{next.label} in {home.title}</p>
      {:else}<p class="title">Every unit is finished</p><p>Open any of them again whenever you like.</p>{/if}
      <p class="total" style:--lit="var(--lcdink)" style:--unlit="light-dark(#1a220d26, #d9ecae22)"><Meter value={done} total={units.length} label="{done} of {units.length} units finished" /><span aria-hidden="true">{done} of {units.length} units</span></p>
    </div>
    {#if next}<a class="button main go" href="#/{course.id}/unit/{next.id}">{done || next.status ? "Continue" : "Start"}<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M2 7h9M7.5 3 11.500 7l-4 4" /></svg></a>{/if}
  </section>

  {#each partsOf(course) as p}
    {const all = $derived(p.modules.flatMap(m => m.units))}
    <section class="part" style:--cord={p.cord}>
      {#if p.title}
        <header><i class="plug"></i><h2>{p.title}</h2>{#if p.optional}<span class="optional">optional</span>{/if}<span class="tally">{doneIn(all)} of {all.length} units</span></header>
      {/if}
      {#each p.modules as m (m.id)}
        <section class={["plate", "module", { full: complete(m.units), open: open[m.id] }]} id="module-{m.id}">
          <div class="face" bind:clientWidth={wide}>
            <h3><button aria-expanded={!!open[m.id]} aria-controls="units-{m.id}" onclick={() => { open[m.id] = !open[m.id]; }}>
              <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M4.500 2.500 8 6 4.500 9.500" /></svg>
              <span>{m.title}<small>{m.goal}</small></span>
            </button></h3>
            <Strip units={m.units} course={course.id} next={next?.id} {room} />
            <p class="tally">{#if complete(m.units)}<b>Finished</b>{:else}{doneIn(m.units)}/{m.units.length}<span class="hidden"> units finished</span>{/if}{#if skippedIn(m.units)}<br>{skippedIn(m.units)} skipped{/if}</p>
          </div>
          <div class="drawer" id="units-{m.id}" inert={!open[m.id]}><div>
            <ol style:--rows={Math.ceil(m.units.length / 2)}>
              {#each m.units as u, i (u.id)}
                <li><a href="#/{course.id}/unit/{u.id}" class={{ next: u.id === next?.id }}><span class="at">{i + 1}</span><Glyph type={u.type} /><span class="name">{u.title}</span><span class="type">{u.label}</span><Status unit={u} short /></a></li>
              {/each}
            </ol>
            <div class="foot"><Reset {course} kind="module" name={m.title} units={m.units} after={refresh} /></div>
          </div></div>
        </section>
      {/each}
    </section>
  {/each}
  <div class="foot"><Reset {course} kind="course" name={course.title} {units} after={refresh} /></div>
</div>

<style>
  .case { position: relative; padding: 16px 40px; border-radius: 14px; background: var(--rack); box-shadow: inset 0 1px #ffffff1f, 0 3px 0 light-dark(#0b0d0e, #000), 0 20px 44px #0b10133d }
  .case::before, .case::after { content: ""; position: absolute; top: 18px; width: 14px; height: round(down, 100% - 36px, 26px); background: radial-gradient(circle, #050607 4.7px, #2b3134 5.1px 5.9px, #0000 6.3px) 0 0 / 14px 26px } /* only whole holes */ .case::before { left: 13px } .case::after { right: 13px }
  .plate { background: linear-gradient(var(--pn), var(--plate)); border-radius: 6px; box-shadow: inset 0 1px var(--shine), 0 2px 5px #0009 }
  .top { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr) auto; gap: 20px 32px; align-items: center; padding: 24px 28px }
  h1 { font-size: clamp(34px, 4.6vw, 60px); font-stretch: 125%; font-weight: 700; line-height: 1 } .who p { margin-top: 12px; color: var(--mut); font-size: 16px; line-height: 1.45; max-width: 44ch }
  .now .title { font: 640 22px/1.3 var(--f); font-stretch: 108%; margin: 1px 0 } .total { display: flex; align-items: center; gap: 14px; margin-top: 11px; white-space: nowrap } .total :global(.good) { box-shadow: none }
  .go { min-height: 60px; padding-inline: 24px; font-size: 18px } .go svg, h3 svg { width: 14px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round } .go svg { transition: translate .2s var(--out) } .go:hover svg { translate: 4px 0 }

  .part { color: var(--rink); margin-top: 22px } .part + .part { margin-top: 28px } header { display: flex; align-items: center; gap: 12px; padding: 0 6px 11px; --foc: #8ab8ff }
  h2 { font-size: 18px } header .tally { margin-left: auto; color: var(--rmut) } .plug { width: 18px; height: 18px; border-radius: 50%; background: var(--cord); box-shadow: 0 0 0 2px #0a0c0d, 0 0 0 3.5px #59656a } .optional { font-size: 14px; color: var(--rmut) }
  .tally { font: 500 13px/1.3 var(--fm); font-stretch: 85%; white-space: nowrap }
  .module { color: var(--ink); scroll-margin-top: calc(var(--top) + 12px) } .module + .module { margin-top: 7px }
  .face { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) auto 76px; gap: 14px 24px; align-items: center; padding: 12px 20px 10px 8px } .face .tally { text-align: right; color: var(--mut) } .face b { color: var(--ok); font-weight: 600 }
  h3 { font-size: 20px; font-stretch: 110%; letter-spacing: -.01em } h3 button { display: flex; gap: 12px; align-items: center; width: 100%; min-height: 56px; padding: 4px 8px; border: 0; border-radius: 7px; background: none; text-align: left; font: inherit; letter-spacing: inherit } h3 button::before { content: ""; position: absolute; inset: 0; border-radius: 6px } h3 button:hover::before { background: light-dark(#0b10130a, #ffffff0a) }
  h3 svg { flex: none; color: var(--mut); transition: rotate .22s var(--out) } .open h3 svg { rotate: 90deg } small { display: block; margin-top: 2px; font: 400 15px/1.4 var(--f); letter-spacing: 0; color: var(--mut) }
  .face :global(.strip) { z-index: 1 }
  .drawer { display: grid; grid-template-rows: 0fr; transition: grid-template-rows .3s var(--out) } .drawer > div { position: relative; /* clips the hidden words of its units too */ overflow: hidden; visibility: hidden; transition: visibility .3s } .open .drawer { grid-template-rows: 1fr } .open .drawer > div { visibility: visible }
  ol { display: grid; grid-auto-flow: column; grid-template: repeat(var(--rows), auto) / repeat(2, minmax(0, 1fr)); gap: 0 28px; margin: 4px 20px 0 34px; padding: 8px 0 16px; border-top: 1px solid var(--line) }
  ol a { display: grid; grid-template-columns: 22px 18px minmax(0, 1fr) auto 12px; gap: 12px; align-items: center; min-height: 42px; padding: 6px 12px 6px 6px; border-radius: 7px; color: inherit; text-decoration: none; font-size: 16px; line-height: 1.3 } ol a:hover { background: light-dark(#0b101312, #ffffff14) }
  .foot:empty { display: none } .foot { padding: 0 20px 14px } .case > .foot { padding: 14px 6px 0; --quiet: var(--rmut); --loud: var(--rink); --rim: #ffffff38; --over: #ffffff14; --foc: #8ab8ff }
  .at { text-align: right; color: var(--mut); font: 500 13px/1 var(--fm); font-stretch: 85% } .name { font-weight: 560 } .type { font-size: 14px; color: var(--mut) } ol :global(.glyph) { color: var(--mut) } .next { background: light-dark(#ff5f1f1f, #ff5f1f26) }
  @media (max-width: 1120px) { .face { grid-template-columns: minmax(0, 1fr) auto } .face :global(.strip) { grid-column: 1 / -1; grid-row: 2; margin-left: 26px } .top { grid-template-columns: minmax(0, 1fr) auto } .now { grid-column: 1 / -1; grid-row: 2 } }
  @media (max-width: 760px) { .case { padding: 10px; border-radius: 10px } .case::before, .case::after { display: none } .face :global(.strip) { display: none } .top { padding: 18px; grid-template-columns: minmax(0, 1fr) } .go { justify-self: start } ol { grid-auto-flow: row; grid-template: none / minmax(0, 1fr); margin-inline: 12px } .total span { white-space: normal } }
</style>
