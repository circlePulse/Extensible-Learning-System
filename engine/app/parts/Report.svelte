<script lang="ts">
  import type { Diagnostic, Problem, RunReport } from "../../types.ts";
  import { pieces } from "../marks.ts";
  import Markdown from "./Markdown.svelte";
  import Output from "./Output.svelte";
  // ran: false if only the messages of the compiler count, and there is no program to speak of.
  // mark: a line of the output that is not as it should be, counted from 1
  // apart: the code compiles by itself, and the errors are about how the tests and the code fit together
  let { report, problem, advice = [], ran = true, apart = false, warn = false, mark }: { report?: Pick<RunReport, "diagnostics"> & Partial<RunReport>; problem?: Problem; advice?: Diagnostic[]; ran?: boolean; apart?: boolean; warn?: boolean; mark?: number } = $props();
  const errors = $derived(report?.diagnostics.filter(d => d.level === "error") ?? []);
  const warnings = $derived(report?.diagnostics.filter(d => d.level === "warning") ?? []);
  const cut = (s: string) => s.length > 20_000 ? `${s.slice(0, 10_000)}\n\n… ${(s.length - 20_000).toLocaleString("en")} characters left out …\n\n${s.slice(-10_000)}` : s;
  const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
  const out = $derived(report?.stdout ?? ""), lines = $derived(out.trimEnd().split("\n").length);
  const [says, hint] = $derived.by((): [string, string?] => {
    switch (report?.state) {
      case "ok": return [lines > 12 ? `Finished, ${lines.toLocaleString("en")} lines` : "Finished"];
      case "crashed": return [report.exited ? `Ended with exit code ${report.exitCode}` : "Compiled, then crashed"];
      case "timed-out": return ["Stopped, out of time", "It was still running when the time ran out. Look for a loop that never ends."];
      case "too-much-output": return ["Stopped, too much output", "It printed without stopping. Look for a loop that never ends."];
      case "too-much-memory": return ["Stopped, too much memory", "It kept asking for more memory. Look for a loop that never ends and keeps adding something."];
      case "stopped": return ["Stopped"];
      default: return [""];
    }
  });
</script>

{#snippet messages(all: Diagnostic[])}{#each all as d, i}{#if i}{"\n\n"}{/if}{#each pieces(d) as p}{#if p.as}<span class={p.as}>{p.text}</span>{:else}{p.text}{/if}{/each}{/each}{/snippet}

{#if problem}
  <div class="slip alert" role="alert"><h3>{problem.title}</h3><p>This is a problem with the app or its setup. Your code was not judged.</p><div class="gap"><Markdown text={problem.detail} /></div></div>
{/if}
{#if errors.length}<Output title="Compiler message" says="{apart ? "The tests can't use the code" : "Did not compile"}, {count(errors.length, "error")}" bad code>{@render messages(errors)}</Output>{/if}
{#if advice.length}<Output title="Linter message" says="{advice.length} {advice.length === 1 ? "piece" : "pieces"} of advice" code>{@render messages(advice)}</Output>{/if}
{#if ran && says && report}
  <Output title="Program output" {says} bad={report.state !== "ok" && report.state !== "stopped"}>{#if mark && mark <= lines && out.trim() && out.length <= 20_000}{#each out.trimEnd().split("\n") as l, i}{#if i + 1 === mark}<span class="here">{l || " "}</span>{:else}{l}{"\n"}{/if}{/each}{:else}{cut(out)}{/if}{#if report.stderr}<span class={["err", { apart: out }]}>{cut(report.stderr.trim())}</span>{:else if !out}<span class="dim">It printed nothing.</span>{/if}</Output>
  {#if hint}<p class="hint">{hint}</p>{/if}
{/if}
{#if warnings.length}<details class="warnings" open={warn}><summary>{count(warnings.length, "compiler warning")}</summary><Output title="Compiler message" says={count(warnings.length, "warning")} code>{@render messages(warnings)}</Output></details>{/if}

<style>
  .hint { margin-top: 10px } .alert h3 { margin-bottom: 4px } .warnings { margin-top: 10px } summary { margin-bottom: 6px }
</style>
