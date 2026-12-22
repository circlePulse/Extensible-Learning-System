<script lang="ts">
  // The socket around a plug. It is drawn in the same svg as the plug, because browsers move ordinary elements to whole
  // pixels, and the two would end up slightly off centre. The empty socket underneath it is hidden meanwhile.
  let { cx, cy, r }: { cx: number; cy: number; r: number } = $props();
</script>

<circle {cx} {cy} {r} class="rim" /><circle {cx} {cy} r={r * .78} class="ring" /><circle {cx} {cy} r={r * .5} />

<style>
  circle { fill: #07090a } .rim { fill: var(--rim, #69757a) } .ring { fill: var(--ring, #98a3a7) }
</style>
