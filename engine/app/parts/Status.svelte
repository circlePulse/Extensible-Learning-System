<script lang="ts">
  import type { UnitSummary } from "../api.ts";
  let { unit, short = false }: { unit: Pick<UnitSummary, "status" | "check">; short?: boolean } = $props();
  const [kind, text] = $derived(
    unit.check !== "passed" ? ["held", unit.check === "failed" ? "Held back" : "Not checked"]
    : unit.status === "done" ? ["done", "Finished"] : unit.status === "review" ? ["review", "Set aside"] : unit.status === "started" ? ["started", "Started"] : ["new", "New"]);
</script>

<span class="status {kind}"><i></i><span class={{ hidden: short }}>{text}</span></span>

<style>
  .status { display: inline-flex; align-items: center; gap: 8px; font: 500 13px/1.2 var(--fm); white-space: nowrap }
  i { flex: none; width: 11px; height: 11px; border-radius: 50%; background: #a7ada5; box-shadow: inset 0 1px 2px #0006 }
  .done i { background: #2c9a55 } .started i { background: var(--own) } .review i { background: var(--bor) } .held i { background: var(--err); border-radius: 2px }
</style>
