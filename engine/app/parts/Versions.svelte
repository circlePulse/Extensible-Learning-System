<script lang="ts">
  // How the learner's own tests did: which versions of the code they accept, and which broken ones they catch.
  import { misses, versionName } from "../../code-task.ts";
  import type { TrialReport } from "../../types.ts";
  import Meter from "./Meter.svelte";
  import Output from "./Output.svelte";
  let { own, path }: { own: TrialReport; path: string } = $props();
  const name = (s: string) => { const t = s.split("::").at(-1)!.replaceAll("_", " "); return t[0].toUpperCase() + t.slice(1); };
  const wrong = $derived(new Set(misses(own))), good = $derived(own.versions.length - wrong.size);
  const rows = $derived(own.versions.map((v, i) => ({ v, i })).sort((a, b) => Number(b.v.right) - Number(a.v.right) || a.i - b.i)); // refusing a right one is the worst mistake, so it comes first
  const lastRefused = $derived(rows.findLast(r => r.v.right && !r.v.mine && wrong.has(r.i))?.i);
</script>

{#if own.state === "no-tests"}<p class="none"><b>{own.ignored.length ? `Every test in ${path} is switched off.` : `There are no tests in ${path} yet.`}</b></p>{/if}
{#if own.state === "only-mine"}<p class="none"><b>Your tests use something that only your own code has.</b> They are also tried on other versions of the code, so they can only use what the task describes. The compiler explains where:</p>{/if}
{#if own.ignored.length}<p class="none">Switched off, so {own.ignored.length === 1 ? "it was" : "they were"} not run: {own.ignored.map(name).join(", ")}</p>{/if}
{#if own.versions.length}
  <p class="sum"><Meter value={good} bad={wrong.size} total={own.versions.length} label="{good} of {own.versions.length} versions judged correctly" /><span>{good} of {own.versions.length} versions judged correctly</span></p>
  <ul>
    {#each rows as { v, i }, n (i)}
      {const bad = $derived(wrong.has(i))}
      <li class={{ bad }} data-version={versionName(own, i)} data-good={!bad} style:--i={n}>
        <p><i></i><span>{versionName(own, i)}{#if v.right && !bad}{" "}was accepted{:else if v.right}{" "}was refused{:else if !bad}{" "}was caught{:else}{" "}got through{/if}</span><b>{bad ? "Not yet" : "Good"}</b></p>
        {#if v.caughtBy}<p class="by">By the test “{name(v.caughtBy)}”</p>{/if}
        {#if v.why}<p class="by">{v.why}</p>{/if}
        {#each v.tests as t}
          <p class="by">{t.state === "timed-out" ? `Your test “${name(t.name)}” takes too long on it.` : v.mine ? `Your test “${name(t.name)}” fails on it, so there is a mistake in one of the two.` : `Your test “${name(t.name)}” fails on it, although the code is right.`}</p>
          {#if t.message}<div class="said"><Output title="What the test said" says={t.at && `${t.at.path}, line ${t.at.line}`} bad>{t.message}</Output></div>{/if}
        {/each}
        {#if i === lastRefused}<p class="by">A test that fails on right code would fail on anything, so it does not count as catching a broken version.</p>{/if}
      </li>
    {/each}
  </ul>
{/if}

<style>
  .none { margin-bottom: 8px }
  .sum { --each: 26px; display: flex; align-items: center; gap: 14px; margin-bottom: 6px; font: 500 13px/1.3 var(--fm); font-stretch: 85%; color: var(--mut) } .sum span { flex: none; max-width: 100% }
  li { padding: 10px 0; border-bottom: 1px solid var(--line); animation: rise .3s calc(var(--i) * 55ms) var(--out) both }
  li > p:first-child { display: flex; align-items: baseline; gap: 11px } li > p > span:first-of-type { flex: 1 } b { font-weight: 620 } li b { white-space: nowrap; color: var(--ok) } .bad b { color: var(--err) }
  li i { flex: none; width: 11px; height: 11px; border-radius: 50%; background: #27b566; box-shadow: 0 0 8px #27b56688 } .bad i { background: var(--err); box-shadow: none }
  .by { margin: 2px 0 0 22px; font-size: 15px; color: var(--mut) } .said { margin: 8px 0 0 22px }
</style>
