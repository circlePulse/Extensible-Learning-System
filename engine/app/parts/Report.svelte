<script lang="ts">
  import type { Diagnostic, Problem, RunReport } from "../../types.ts";
  import Markdown from "./Markdown.svelte";
  let { report, notes = [], problem, advice = [], titled = true, warn = false }: { report?: Pick<RunReport, "state" | "diagnostics" | "stdout" | "stderr" | "seconds" | "exited" | "exitCode">; notes?: { code: string; note: string }[]; problem?: Problem; advice?: Diagnostic[]; titled?: boolean; warn?: boolean } = $props();
  const errors = $derived(report?.diagnostics.filter(d => d.level === "error") ?? []);
  const warnings = $derived(report?.diagnostics.filter(d => d.level === "warning") ?? []);
  const place = (d: Diagnostic) => { const s = d.spans.find(s => s.primary); return s ? `${s.path}, line ${s.line}` : ""; };
  const cut = (s: string) => s.length > 20_000 ? `${s.slice(0, 10_000)}\n\n… ${(s.length - 20_000).toLocaleString("en")} characters left out …\n\n${s.slice(-10_000)}` : s;
  const said = $derived(report && {
    "crashed": report.exited ? `It ended with exit code ${report.exitCode}.` : "It compiled, then crashed.", "timed-out": "It was still running when the time ran out, so it was stopped. Look for a loop that never ends.",
    "too-much-output": "It printed without stopping, so it was stopped. Look for a loop that never ends.", "too-much-memory": "It kept asking for more memory, so it was stopped. Look for a loop that never ends and keeps adding something.", "stopped": "It was stopped.", "ok": "", "build-failed": "", "problem": "",
  }[report.state]);
</script>

{#if problem}
  <div class="lcd fault" role="alert"><h3>{problem.title}</h3><p>This is a problem with the app or its setup. Your code was not judged.</p><div class="gap"><Markdown text={problem.detail} /></div></div>
{/if}
{#snippet entry(d: Diagnostic, kind = d.level === "error" ? "Compiler error" : "Compiler warning")}
  {const note = $derived(notes.find(n => n.code === d.code))}
  <li class={d.level}>
    <p><b>{kind}{d.code ? ` ${d.code}` : ""}</b> {#if place(d)}<span class="place">{place(d)}</span>{/if}</p>
    <p class="message">{d.message}</p>
    {#if note}<div class="lcd note"><Markdown text={note.note} /></div>{/if}
    <details><summary>{kind === "Advice" ? "The linter's own words" : "Full compiler message"}</summary><pre class="screen">{d.rendered.trimEnd()}</pre></details>
  </li>
{/snippet}
{#if errors.length}<ul class="diagnostics">{#each errors as d}{@render entry(d)}{/each}</ul>{/if}
{#if advice.length}<section class="advice">{#if titled}<h3>Style advice</h3>{/if}<ul class="diagnostics">{#each advice as d}{@render entry(d, "Advice")}{/each}</ul></section>{/if}
{#if said}<p class="said">{said}</p>{/if}
{#if report && report.state !== "build-failed" && report.state !== "problem" && (report.stdout || report.stderr || report.state === "ok")}
  <pre class="screen output"><span>Program output</span>{cut(report.stdout)}{#if report.stderr}<em>{cut(report.stderr)}</em>{/if}</pre>
{/if}
{#if warnings.length}<details class="warnings" open={warn}><summary>{warnings.length} compiler {warnings.length === 1 ? "warning" : "warnings"}</summary><ul class="diagnostics">{#each warnings as d}{@render entry(d)}{/each}</ul></details>{/if}

<style>
  .diagnostics { display: grid; gap: 12px }
  li { padding: 14px 18px; border-radius: 8px; background: light-dark(#ffe6de, #38201a); box-shadow: inset 0 0 0 1px light-dark(#b9240f3d, #ff8a723d); animation: rise .3s var(--out) both } li.warning { background: light-dark(#fff3cf, #3a311a); box-shadow: inset 0 0 0 1px light-dark(#d9a51466, #d9a51440) }
  .place { color: var(--mut); font-size: 15px; margin-left: 8px } .message { font: 430 13.5px/1.75 var(--fm); font-stretch: 80%; margin-top: 2px; overflow-wrap: anywhere }
  .note { margin-top: 10px } details { margin-top: 10px } details pre { margin-top: 8px }
  .advice h3 { margin-bottom: 10px }
  .output > span { display: block; color: var(--com); font-size: 12.5px } .output { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 340px; animation: power .38s var(--out) } @keyframes power { from { clip-path: inset(0 0 100% 0 round 8px); filter: brightness(2.2) } } .output em { font-style: normal; color: var(--errc) }
  .said { font-weight: 620; margin: 10px 0 } .fault h3 { margin-bottom: 4px } .warnings { margin-top: 14px } .warnings ul { margin-top: 12px }
</style>
