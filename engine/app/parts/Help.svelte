<script lang="ts">
  // What came of a button that helps with the code: its own tests, the formatter or the linter.
  import type { Help } from "../../assist.ts";
  import Report from "./Report.svelte";
  import Tests from "./Tests.svelte";
  let { help }: { help: Help } = $props();
  const names = (files: { path: string }[]) => files.map(f => f.path).join(", ");
  const build = $derived(help.tool === "test" ? help.tests : help.tool === "style" ? help.style : undefined);
  const problem = $derived(help.tool === "format" ? help.format.problem : build?.problem);
</script>

{#if problem}<Report {problem} />
{:else}
  {#if help.tool === "format"}
    {#if help.format.state === "broken"}<p class="said">The formatter can't read {help.format.at}. There is a mistake in it that the compiler can explain.</p>
    {:else if help.format.skipped?.length}<p class="said">{#if help.format.files.length}Tidied up: {names(help.format.files)}. {/if}Some of {help.format.skipped[0].path} was left alone, because the code says <code>{help.format.skipped[0].by}</code>.</p>
    {:else if help.format.files.length}<p class="said">Tidied up: {names(help.format.files)}</p>
    {:else}<p class="said">It is tidy already, so nothing changed.</p>{/if}
  {:else if build?.state === "build-failed"}<p class="said">It does not compile yet.</p>
  {:else if help.tool === "style" && !help.style.advice.length}<p class="said">The linter has no advice for this code.</p>
  {:else if help.tool === "test"}
    {#if help.tests.tests.length}<Tests report={help.tests} />{:else}<p class="said">There are no tests in this code yet.</p>{/if}
  {/if}
  {#if build}<Report report={{ state: "build-failed", stdout: "", stderr: "", diagnostics: build.diagnostics }} notes={help.notes} advice={help.tool === "style" ? help.style.advice : []} titled={false} />{/if}
{/if}

<style>
  .said { font-weight: 620 }
</style>
