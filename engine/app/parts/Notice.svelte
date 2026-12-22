<script lang="ts">
  import { api, type CourseSummary } from "../api.ts";
  // Says when something about the setup or the checks needs attention. Silent otherwise.
  // urgent: only what keeps the learner from working, for places where the rest would be in the way.
  let { course, urgent = false }: { course: CourseSummary; urgent?: boolean } = $props();
  let text = $state("");
  $effect(() => {
    const units = course.modules.flatMap(m => m.units), held = units.filter(u => u.check !== "passed").length;
    Promise.all([api(`courses/${course.id}/setup`), api<any[]>(`courses/${course.id}/checks`)]).then(([setup, checks]) => {
      const versions = [...new Set(checks.map(c => c.version).filter(Boolean))].filter(v => v !== setup.version);
      text = !setup.ok ? "Some tools are missing, so code cannot run yet. You can still read."
        : held ? `${held} ${held === 1 ? "unit is" : "units are"} closed until the course check passes.`
        : versions.length && !urgent ? `This course was last checked with version ${versions.join(", ")}. You have ${setup.version}. Run the checks again to be sure nothing changed.` : "";
    }, () => {});
  });
</script>

{#if text}<p class="notice"><i></i><span>{text}</span> <a href="#/{course.id}/checks">Open Setup and checks</a></p>{/if}

<style>
  span { flex: 0 1 auto; max-width: calc(100% - 22px) } .notice { display: flex; align-items: center; gap: 6px 12px; flex-wrap: wrap; margin-bottom: 20px; padding: 9px 16px; border-radius: 8px; background: light-dark(#fff3cf, #3a311a); box-shadow: inset 0 0 0 1px light-dark(#d9a51499, #d9a51455); font-size: 15px } i { width: 10px; height: 10px; border-radius: 50%; background: var(--warn); box-shadow: 0 0 8px #d9a51488 } a { font-weight: 560 }
</style>
