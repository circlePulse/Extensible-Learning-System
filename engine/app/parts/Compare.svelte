<script lang="ts">
  // What a program should have printed, and in words where its output leaves that. The output itself stands below, with the same line marked.
  import type { Apart } from "../../types.ts";
  let { apart, printed }: { apart: Apart; printed: string } = $props();
  const want = $derived(apart.want.split("\n")), got = $derived(printed.trimEnd().split("\n"));
  const said = $derived(!printed.trim() ? "It should print something, but it prints nothing." : apart.line > got.length ? `The output stops too early. Line ${apart.line} is missing.`
    : apart.line > want.length ? `The output goes on for too long. It should end after line ${want.length}.` : want.length === 1 && got.length === 1 ? "It prints something else." : `Line ${apart.line} is the first one that is different.`);
</script>

<p><b>{said}</b></p>
<div class="slip"><span class="tape">It should print</span><pre>{#each want as l, i}<span class={{ here: i + 1 === apart.line }}>{l || " "}</span>{/each}</pre></div>

<style>
  .slip { margin-block: 25px 0; padding-bottom: 12px } pre { font: 440 14px/1.62 var(--fm); font-stretch: 82%; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 340px; overflow: auto; margin-inline: -20px } pre span { display: block; padding-inline: 20px } pre .here { background: color-mix(in srgb, var(--ink) 11%, #0000); box-shadow: inset 5px 0 var(--ink); font-weight: 680 }
</style>
