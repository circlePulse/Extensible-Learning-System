<script lang="ts">
  import { api, type CourseSummary } from "../api.ts";
  // Says when something about the setup or the checks needs attention. Silent otherwise.
  let { course }: { course: CourseSummary } = $props();
  let text = $state("");
  $effect(() => {
    const units = course.modules.flatMap(m => m.units), held = units.filter(u => u.check !== "passed").length;
    Promise.all([api(`courses/${course.id}/setup`), api<any[]>(`courses/${course.id}/checks`)]).then(([setup, checks]) => {
      const versions = [...new Set(checks.map(c => c.version).filter(Boolean))].filter(v => v !== setup.version);
      text = !setup.ok ? "Some tools are missing, so code cannot run yet. You can still read."
        : held ? `${held} ${held === 1 ? "unit is" : "units are"} closed until the course check passes.`
        : versions.length ? `This course was last checked with version ${versions.join(", ")}. You have ${setup.version}. Run the checks again to be sure nothing changed.` : "";
    }, () => {});
  });
</script>

{#if text}<p class="lcd notice"><span>{text}</span> <a class="button" href="#/{course.id}/checks">Open Setup and checks</a></p>{/if}

<style>.notice { display: flex; justify-content: space-between; align-items: center; gap: 12px 24px; flex-wrap: wrap; margin-bottom: 20px }</style>
