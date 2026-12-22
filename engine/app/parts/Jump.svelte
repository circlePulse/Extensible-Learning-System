<script lang="ts">
  // Command and K: go to any unit, module or page by typing part of its name.
  import type { CourseSummary, UnitSummary } from "../api.ts";
  import { homeOf, nextUnit, partOf, unitsOf } from "../course.ts";
  import Glyph from "./Glyph.svelte";
  import Status from "./Status.svelte";
  type Item = { to: string; text: string; about: string; unit?: UnitSummary; hint?: string; cord?: string };
  let { course, unit }: { course: CourseSummary; unit?: string } = $props();

  let dialog = $state<HTMLDialogElement>()!, list = $state<HTMLUListElement>();
  let words = $state(""), at = $state(0);
  const pages = $derived<Item[]>([{ to: "", text: "Course map", about: "Every module and unit" }, { to: "checks", text: "Setup and checks", about: "Your tools and the course check" }, { to: "reviews", text: "Set aside", about: "Answers you sent for review" }, { to: "progress", text: "Progress", about: "Save, bring in or go back" }]);
  const asItem = (u: UnitSummary, hint?: string): Item => { const m = homeOf(course, u.id)!; return { to: `unit/${u.id}`, text: u.title, about: m.title, unit: u, hint, cord: partOf(course, m).cord }; };
  const courses: Item = { to: "/", text: "All courses", about: "Open or add a course" };
  const everything = $derived<Item[]>([...course.modules.map(m => ({ to: `module/${m.id}`, text: m.title, about: m.part ?? "Module", cord: partOf(course, m).cord })), ...unitsOf(course).map(u => asItem(u)), ...pages, courses]);

  const start = $derived.by<Item[]>(() => {
    const units = unitsOf(course), here = units.findIndex(u => u.id === unit), go = nextUnit(course), first: Item[] = [];
    if (here >= 0 && units[here + 1]) first.push(asItem(units[here + 1], "Next"));
    if (here > 0) first.push(asItem(units[here - 1], "Previous"));
    if (go && go.id !== unit && !first.some(i => i.unit === go)) first.unshift(asItem(go, "Continue"));
    return [...first, ...pages, courses];
  });
  const found = $derived.by<Item[]>(() => {
    const parts = words.toLowerCase().split(/\s+/).filter(Boolean);
    if (!parts.length) return start;
    const score = (i: Item) => { const t = i.text.toLowerCase(); return t.startsWith(parts[0]) ? 0 : t.includes(` ${parts[0]}`) ? 1 : t.includes(parts[0]) ? 2 : 3; };
    return everything.filter(i => { const all = `${i.text} ${i.about} ${i.unit?.label ?? ""}`.toLowerCase(); return parts.every(p => all.includes(p)); }).sort((a, b) => score(a) - score(b)).slice(0, 50);
  });

  export function open() { if (dialog.open) return dialog.close(); words = ""; at = 0; dialog.showModal(); }
  function go(i?: Item) { if (!i) return; dialog.close(); location.hash = i === courses ? "#/" : `#/${course.id}${i.to && `/${i.to}`}`; }
  function keys(e: KeyboardEvent) {
    const move = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (move && found.length) { e.preventDefault(); at = (at + move + found.length) % found.length; requestAnimationFrame(() => list?.children[at]?.scrollIntoView({ block: "nearest" })); }
    if (e.key === "Enter") { e.preventDefault(); go(found[at]); }
  }
</script>

<dialog bind:this={dialog} aria-label="Jump to" onclick={e => { if (e.target === dialog) dialog.close(); }}>
  <div class="box">
    <!-- svelte-ignore a11y_autofocus (the dialog was opened to type in it) -->
    <input type="text" autofocus autocomplete="off" spellcheck="false" placeholder="Type part of a unit or module name" role="combobox" aria-label="Jump to a unit, module or page" aria-expanded="true" aria-controls="jump-list" aria-activedescendant={found.length ? `jump-${at}` : undefined} bind:value={words} oninput={() => { at = 0; }} onkeydown={keys} />
    <ul id="jump-list" role="listbox" aria-label="Places" bind:this={list}>
      {#each found as i, n (i.to)}
        <!-- svelte-ignore a11y_click_events_have_key_events (the keys are handled by the text field) -->
        <li id="jump-{n}" role="option" aria-selected={n === at} onclick={() => go(i)} onpointermove={() => { at = n; }}>
          {#if i.unit}<Glyph type={i.unit.type} />{:else}<i class="dot" style:background={i.cord ?? "var(--mut)"}></i>{/if}
          <span class="name">{#if i.hint}<b>{i.hint}</b> {/if}{i.text}</span><span class="about">{i.about}</span>{#if i.unit}<Status unit={i.unit} short />{:else}<span></span>{/if}
        </li>
      {/each}
    </ul>
    {#if !found.length}<p>Nothing has that name. Try one word of the title, or a type such as “quiz”.</p>{/if}
  </div>
</dialog>

<style>
  dialog { width: min(660px, calc(100vw - 28px)); max-width: none; margin: 12vh auto auto; padding: 0; border: 0; border-radius: 12px; background: var(--pn); color: var(--ink); box-shadow: inset 0 1px var(--shine), 0 24px 70px #000a }
  dialog::backdrop { background: #0b1013a6 } dialog[open] { animation: rise .2s var(--out) }
  input { width: 100%; height: 60px; padding: 0 22px; border: 0; border-bottom: 1px solid var(--line); background: none; font-size: 19px; outline: none } input::placeholder { color: var(--mut); opacity: 1 }
  ul { max-height: min(430px, 56vh); overflow: auto; padding: 8px } li { display: grid; grid-template-columns: 20px minmax(0, 1fr) auto 12px; gap: 13px; align-items: center; min-height: 44px; padding: 6px 13px; border-radius: 7px; cursor: pointer }
  [aria-selected=true] { background: var(--ink); color: var(--pn) } [aria-selected=true] .about { color: inherit; opacity: .8 }
  .dot { width: 12px; height: 12px; border-radius: 50%; margin: auto } .name { font-weight: 560 } b { font-weight: 560; opacity: .72 } b::after { content: ":" } .about { font-size: 14px; color: var(--mut); text-align: right } p { padding: 18px 22px 24px; color: var(--mut) }
</style>
