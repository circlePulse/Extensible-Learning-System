<script lang="ts">
  // What came of a button that helps with the code: its own tests, the formatter, the linter, the slow run or the expanded code.
  import type { Help } from "../../assist.ts";
  import Report from "./Report.svelte";
  import CodeView from "./CodeView.svelte";
  import Tests from "./Tests.svelte";
  import Watched from "./Watched.svelte";
  let { help, language = "" }: { help: Help; language?: string } = $props();
  const names = (files: { path: string }[]) => files.map(f => f.path).join(", ");
  const build = $derived(help.tool === "test" ? help.tests : help.tool === "style" ? help.style : help.tool === "watch" ? help.watch : help.tool === "expand" ? help.expand : undefined);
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
  {:else if help.tool === "watch"}<Watched report={help.watch} />
  {:else if help.tool === "expand"}<p class="said">This is what the compiler makes of it before it goes on.</p><CodeView code={help.expand.code} {language} label="Expanded code" />
  {:else if help.tool === "style" && !help.style.advice.length}<p class="said">The linter has no advice for this code.</p>
  {:else if help.tool === "test"}
    {#if help.tests.tests.length}<Tests report={help.tests} />{:else}<p class="said">There are no tests in this code yet.</p>{/if}
  {/if}
  {#if build}<Report report={{ diagnostics: build.diagnostics }} ran={false} advice={help.tool === "style" ? help.style.advice : []} />{/if}
{/if}

<style>
  .said { font-weight: 620 }
</style>
