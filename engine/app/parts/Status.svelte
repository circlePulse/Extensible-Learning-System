<script lang="ts">
  import type { UnitSummary } from "../api.ts";
  let { unit, short = false }: { unit: Pick<UnitSummary, "status" | "check">; short?: boolean } = $props();
  const [kind, text] = $derived(
    unit.check !== "passed" ? ["held", unit.check === "failed" ? "Held back" : "Not checked"]
    : unit.status === "done" ? ["done", "Finished"] : unit.status === "review" ? ["review", "Set aside"] : unit.status === "skipped" ? ["skipped", "Skipped"] : unit.status === "started" ? ["started", "Started"] : ["new", "New"]);
</script>

<span class="status {kind}" title={short ? text : undefined}><i></i><span class={{ hidden: short }}>{text}</span></span>

<style>
  .status { display: inline-flex; align-items: center; gap: 8px; font: 500 13px/1.2 var(--fm); font-stretch: 85%; white-space: nowrap }
  i { flex: none; width: 11px; height: 11px; border-radius: 50%; background: light-dark(#0b101338, #ffffff30); box-shadow: inset 0 1px 2px #0006 }
  .done i { background: #27b566; box-shadow: inset 0 1px #fff8, 0 0 8px #27b56688 } .started i { background: linear-gradient(90deg, var(--own) 50%, #0000 50%) , light-dark(#0b101338, #ffffff30) } .review i { background: #4b8df5; box-shadow: inset 0 1px #fff8 } .skipped i { background: none; box-shadow: inset 0 0 0 2px var(--mut) } .held i { background: var(--err); border-radius: 2px }
</style>
