<script lang="ts">
  // What the slow run saw: a mistake that an ordinary run lets pass, or why it could not say anything.
  import type { WatchReport } from "../../types.ts";
  import { pieces } from "../marks.ts";
  import Output from "./Output.svelte";
  let { report, judged = false }: { report: WatchReport; judged?: boolean } = $props(); // judged: it decides about an answer
  const said = $derived({
    ok: `${report.by} watched every step and found no hidden mistake.`, found: `${judged ? `The tests pass, but ${report.by}` : report.by} found a mistake that an ordinary run lets pass.`,
    failed: `It goes wrong while ${report.by} watches it, but not because of a hidden mistake.`, cannot: `${report.by} can't follow this code, so it could not look for hidden mistakes.`,
    "too-slow": `It was still running when the time ran out. ${report.by} is many times slower than an ordinary run. Look for a loop that never ends. If there is none, close other programs and try again.`,
    "too-much": `It kept asking for more memory, or kept printing, so ${report.by} was stopped. Look for a loop that never ends.`, "build-failed": judged ? `The tests pass, but the tests that ${report.by} runs can't use this code.` : "It does not compile yet.", problem: "",
  }[report.state]);
</script>

{#if said}<p class="said">{said}</p>{/if}
{#if report.findings.length}
  <Output title="{report.by}’s message" says={report.state === "found" ? "Hidden mistake" : "Not looked at"} bad code>{#each report.findings as d, i}{#if i}{"\n\n"}{/if}{#each pieces(d) as p}{#if p.as}<span class={p.as}>{p.text}</span>{:else}{p.text}{/if}{/each}{/each}</Output>
{/if}
{#if judged && report.diagnostics.length}<Output title="Compiler message" says="The tests can’t use the code" bad code>{#each report.diagnostics as d, i}{#if i}{"\n\n"}{/if}{#each pieces(d) as p}{#if p.as}<span class={p.as}>{p.text}</span>{:else}{p.text}{/if}{/each}{/each}</Output>{/if}
{#if report.state === "failed" || (!judged && (report.state === "ok" || (report.state === "found" && report.output)))}<div class="printed"><Output title="Program output" says={report.state === "failed" ? "Went wrong" : ""} bad={report.state === "failed"}>{#if report.output}{report.output}{:else}<span class="dim">It printed nothing.</span>{/if}</Output></div>{/if}

<style>
  .said { font-weight: 620; margin-bottom: 12px } .printed { margin-top: 12px }
</style>
