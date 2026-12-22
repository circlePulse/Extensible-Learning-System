<script lang="ts">
  import type { RunReport } from "../../types.ts";
  import Markdown from "./Markdown.svelte";
  import Report from "./Report.svelte";
  // Says so when the program in a diagram is not one that simply runs, so nobody takes the steps for a real run.
  type Answer = { report: RunReport; notes: { code: string; note: string }[] };
  let { program, ask }: { program: { refused?: { code?: string }; crashes?: boolean; notRun?: { because: "never-ends" | "must-not-run"; why: string } }; ask: () => Promise<Answer | undefined> } = $props();
  let answer = $state.raw<Answer>(), busy = $state(false);
  async function show() { if (busy) return; busy = true; answer = await ask(); busy = false; }
  const title = $derived(program.refused ? "The compiler refuses this program, so it never runs." : program.crashes ? "This program crashes at the end." : program.notRun?.because === "never-ends" ? "This program never ends." : program.notRun ? "This program is never run here." : "");
</script>

{#if title}
  <div class="fate" data-fate={program.refused ? "refused" : program.crashes ? "crashes" : program.notRun?.because}>
    <p><b>{title}</b> {#if program.refused}The steps show what the compiler sees, line by line.{:else if program.notRun}<Markdown inline text={program.notRun.why} />{/if}</p>
    {#if program.refused && !answer}<button class="button" disabled={busy} onclick={show}>{busy ? "Asking the compiler…" : "Show the compiler's message"}</button>{/if}
    {#if answer}<div class="answer"><Report report={answer.report} notes={answer.notes} problem={answer.report.problem} /></div>{/if}
  </div>
{/if}

<style>
  .fate { background: light-dark(#fff3cf, #3a311a); box-shadow: inset 0 0 0 1px light-dark(#d9a51466, #d9a51440); border-radius: 8px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 20px; padding: 13px 18px; margin-bottom: 18px; font-size: 16px } p { flex: 1 1 300px } .answer { flex: 1 1 100% }
</style>
