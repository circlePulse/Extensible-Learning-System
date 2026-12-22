<script lang="ts">
  import { tick } from "svelte";
  import { api, type CourseSummary } from "./api.ts";
  import { unitsOf } from "./course.ts";
  import { flip, lit } from "./lights.ts";
  import Checks from "./pages/Checks.svelte";
  import Course from "./pages/Course.svelte";
  import Courses from "./pages/Courses.svelte";
  import Progress from "./pages/Progress.svelte";
  import Reviews from "./pages/Reviews.svelte";
  import Unit from "./pages/Unit.svelte";
  import Jump from "./parts/Jump.svelte";
  import Rack from "./parts/Rack.svelte";
  import { still } from "./ropes.svelte.ts";

  let route = $state(read());
  let course = $state<CourseSummary>();
  let fault = $state("");
  let light = $state(lit()), jump = $state<Jump>();
  const inUnit = $derived(route.page === "unit" && !!course && course.id === route.id);

  // the rack stands beside the work on a wide window and slides over it on a narrow one
  const room = matchMedia("(min-width: 1080px)");
  let wide = $state(room.matches), standing = $state(true), drawer = $state<HTMLDialogElement>();
  $effect(() => { const f = () => { wide = room.matches; }; room.addEventListener("change", f); return () => room.removeEventListener("change", f); });

  const apple = /Mac|iP/.test(navigator.platform);
  function read() {
    const [id = "", page = "", unit = ""] = location.hash.replace(/^#\/?/, "").split("/").map(decodeURIComponent);
    return { id, page, unit };
  }
  async function load(id: string) {
    fault = "";
    try { const c = await api<CourseSummary>(`courses/${id}`); if (route.id === id) course = c; } catch (e) { fault = (e as Error).message; }
  }
  $effect(() => { const id = route.id; if (id) load(id); else course = undefined; });
  $effect(() => { document.title = [course && inUnit ? unitsOf(course).find(u => u.id === route.unit)?.title : undefined, course?.title ?? "Learning system"].filter(Boolean).join(" · "); });

  // The new page is shown once it has its content, so the work slides over in one piece.
  let arrived = () => {};
  let moved = $state(false); // the app opens at the course when there is only one, but whoever goes to the list wants to see it
  function follow() {
    moved = true;
    const to = read(), units = course ? unitsOf(course).map(u => u.id) : [], back = route.page === "unit" && (to.page !== "unit" || units.indexOf(to.unit) < units.indexOf(route.unit));
    drawer?.close();
    const swap = async () => {
      const ready = to.page === "unit" && to.unit !== route.unit ? new Promise<void>(r => { arrived = r; setTimeout(r, 400); }) : undefined;
      route = to;
      if (to.page !== "module") scrollTo({ top: 0, behavior: "instant" });
      await tick(); await ready; await tick();
      if (!document.activeElement || document.activeElement === document.body) document.querySelector<HTMLElement>("main")?.focus({ preventScroll: true });
    };
    if (!document.startViewTransition || still()) return void swap();
    document.documentElement.style.setProperty("--way", back ? "-1" : "1");
    document.startViewTransition(swap).finished.catch(() => {});
  }
  // Progress was brought in on another page of this browser. What this page still shows, and would save, is out of date.
  const others = new BroadcastChannel("els-progress");
  others.onmessage = e => { if (e.data === route.id) location.reload(); };
  function keys(e: KeyboardEvent) {
    if (e.key.toLowerCase() !== "k" || e.altKey || e.shiftKey || !(apple ? e.metaKey : e.ctrlKey) || !jump) return;
    e.preventDefault(); e.stopPropagation(); jump.open();
  }
</script>

<svelte:window onhashchange={follow} onkeydowncapture={keys} />

<a class="skip" href="#main" onclick={e => { e.preventDefault(); document.querySelector<HTMLElement>("main")?.focus(); }}>Skip to the content</a>
<header class="bar">
  {#if inUnit}
    <button class="menu" aria-label="Units" title="Units" aria-expanded={wide ? standing : undefined} aria-haspopup={wide ? undefined : "dialog"} onclick={() => { if (wide) standing = !standing; else { drawer?.showModal(); drawer?.querySelector<HTMLElement>("[aria-current]")?.focus(); } }}><svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2.5" y="3.5" width="15" height="13" rx="2" /><path d="M8 3.5v13" /></svg></button>
  {/if}
  <a class="brand" href="#/{course?.id ?? ''}"><svg viewBox="0 0 40 30" aria-hidden="true"><path class="edge" d="M8 8C9 31 31 31 32 8" /><path class="core" d="M8 8C9 31 31 31 32 8" /><circle cx="8" cy="8" r="5.5" /><circle cx="32" cy="8" r="5.5" /></svg>{course?.title ?? "Learning system"}</a>
  {#if course}
    <nav aria-label="Course" {@attach n => { void route.page; const at = n.querySelector<HTMLElement>("[aria-current]"); n.scrollLeft = at ? at.offsetLeft - n.offsetLeft - (n.clientWidth - at.offsetWidth) / 2 : 0; }}>
      <a href="#/">All courses</a>
      <a href="#/{course.id}" aria-current={!route.page || route.page === "module" ? "page" : undefined}>Course map</a>
      <a href="#/{course.id}/checks" aria-current={route.page === "checks" ? "page" : undefined}>Setup and checks</a>
      <a href="#/{course.id}/reviews" aria-current={route.page === "reviews" ? "page" : undefined}>Set aside</a>
      <a href="#/{course.id}/progress" aria-current={route.page === "progress" ? "page" : undefined}>Progress</a>
    </nav>
    <button class="find" onclick={() => jump?.open()}><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 4 4" /></svg><span>Jump to</span><kbd>{apple ? "⌘K" : "Ctrl K"}</kbd></button>
  {/if}
  <button class="lights" role="switch" aria-checked={light} aria-label="Lights" title={light ? "Lights off" : "Lights on"} onclick={() => { flip(); light = lit(); }}><i></i></button>
</header>

<div class={["floor", { split: inUnit && wide && standing }]}>
  {#if course && inUnit && wide && standing}<aside><Rack {course} unit={route.unit} /></aside>{/if}
  <main id="main" tabindex="-1" class={{ wide: !inUnit }}>
    {#if fault}
      <section class="panel"><h1>This course could not be opened</h1><p class="gap">{fault}</p><p class="gap"><a class="button" href="#/">All courses</a></p></section>
    {:else if !route.id}
      <Courses only={!moved} />
    {:else if course && course.id === route.id}
      {#if route.page === "checks"}<Checks {course} refresh={() => load(route.id)} />
      {:else if route.page === "reviews"}<Reviews {course} />
      {:else if route.page === "progress"}<Progress {course} changed={() => { others.postMessage(route.id); return load(route.id); }} />
      {:else if route.page === "unit"}{#key route.unit}<Unit {course} id={route.unit} refresh={() => load(route.id)} onready={() => arrived()} />{/key}
      {:else}<Course {course} module={route.page === "module" ? route.unit : undefined} refresh={() => load(route.id)} />{/if}
    {/if}
  </main>
</div>
{#if course && inUnit && !wide}
  <dialog class="drawer" aria-label="Units" bind:this={drawer} onclick={e => { if (e.target === drawer) drawer?.close(); }}><Rack {course} unit={route.unit} /><button class="shut" aria-label="Close" onclick={() => drawer?.close()}><svg viewBox="0 0 14 14" aria-hidden="true"><path d="m3 3 8 8M11 3l-8 8" /></svg></button></dialog>
{/if}
{#if course}<Jump bind:this={jump} {course} unit={inUnit ? route.unit : undefined} />{/if}

<style>
  .skip { position: fixed; z-index: 30; left: 12px; top: -60px; padding: 10px 16px; border-radius: 7px; background: var(--pn); color: var(--ink) } .skip:focus { top: 8px }
  .bar { --foc: #8ab8ff; position: sticky; z-index: 10; top: 0; display: flex; align-items: center; gap: 6px; height: var(--top); padding-inline: 14px; background: var(--rack); color: var(--rink); box-shadow: inset 0 -1px var(--rline); view-transition-name: bar }
  .bar a { display: flex; align-items: center; color: inherit; text-decoration: none; height: 40px; padding-inline: 12px; border-radius: 8px }
  .brand { gap: 11px; font: 640 18px/1 var(--f); font-stretch: 116% } .brand svg { width: 34px; overflow: visible } .brand circle { fill: #0a0c0d; stroke: #97a2a6; stroke-width: 3 }
  .brand path { fill: none; stroke-linecap: round; transform-origin: 20px 8px } .edge { stroke: #000; stroke-width: 8 } .core { stroke: var(--own); stroke-width: 5.5 }
  .brand:hover path { animation: swing .9s ease-out } @keyframes swing { 20% { transform: skewX(14deg) } 45% { transform: skewX(-9deg) } 70% { transform: skewX(4deg) } }
  nav { display: flex; gap: 2px; margin-left: 8px; white-space: nowrap } nav a { flex: none } nav a { color: var(--rmut); font-weight: 540; font-size: 16px } nav a:hover { color: #fff; background: var(--rack2) } nav [aria-current] { color: #fff; box-shadow: inset 0 -3px var(--own); border-radius: 8px 8px 0 0; height: var(--top); margin-block: -8px }
  .menu { display: grid; place-items: center; width: 40px; height: 40px; border: 0; border-radius: 8px; background: none; color: var(--rmut) } .menu:hover { background: var(--rack2); color: #fff } .menu svg { width: 20px } .menu svg, .find svg { fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round }
  .find { display: flex; align-items: center; gap: 10px; height: 38px; margin-left: auto; padding: 0 9px 0 13px; border: 0; border-radius: 8px; background: #0a0c0d; color: var(--rmut); box-shadow: inset 0 2px 4px #000, 0 1px #ffffff1a; font-size: 15px } .find:hover { color: #fff } .find svg { width: 15px } .find kbd { margin-left: 22px; border-color: #5d686c }
  .lights { position: relative; flex: none; display: grid; align-items: center; width: 54px; height: 30px; margin-left: 10px; padding: 3px; border: 0; border-radius: 8px; background: #0a0c0d; box-shadow: inset 0 2px 4px #000, 0 1px #ffffff1a } .bar > .brand + .lights { margin-left: auto }
  .lights::before { content: ""; position: absolute; inset: -7px 0 } /* easier to hit than it looks */ .lights i { width: 24px; height: 24px; border-radius: 6px; background: linear-gradient(#59646a, #39424a); box-shadow: inset 0 1px #ffffff40, 0 2px 3px #000; transition: translate .22s var(--snap), background .2s } .lights[aria-checked=true] i { translate: 24px 0; background: linear-gradient(#ffe08a, #ffc21a); box-shadow: inset 0 1px #fff9, 0 0 14px #ffc21a88 }
  .split { display: grid; grid-template-columns: 300px minmax(0, 1fr); align-items: start } main:focus { outline: none }
  aside { position: sticky; top: var(--top); height: calc(100vh - var(--top)); display: grid; background: var(--rack); box-shadow: inset -1px 0 var(--rline); view-transition-name: rack }
  .drawer { width: min(320px, 88vw); height: 100dvh; max-height: none; margin: 0; padding: 0; border: 0; background: var(--rack); box-shadow: 0 0 60px #000 } .drawer[open] { display: grid; animation: slide .24s var(--out) } .shut { border: 0; background: none; position: absolute; top: 12px; right: 10px; display: grid; place-items: center; width: 40px; height: 40px; border-radius: 7px; color: var(--rmut) } .shut:hover { background: #ffffff14; color: var(--rink) } .shut svg { width: 16px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round } .drawer::backdrop { background: #0b1013a6 } @keyframes slide { from { translate: -100% 0 } }
  @media (max-width: 1040px) { .find kbd { display: none } .find span { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%) } .find { padding: 0 11px } nav a { font-size: 15px; padding-inline: 8px } }
  @media (max-width: 800px) { :global(:root:has(.bar nav)) { --top: 100px } .bar { flex-wrap: wrap; align-content: center; gap: 0 4px } nav { order: 9; width: 100%; margin: 0; overflow-x: auto; scrollbar-width: none; padding-right: 22px; mask: linear-gradient(90deg, #000 calc(100% - 26px), #0000) } nav a { outline-offset: -3px } nav [aria-current] { height: 40px; margin: 0 } }
</style>
