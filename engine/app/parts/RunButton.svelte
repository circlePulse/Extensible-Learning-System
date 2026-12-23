<script lang="ts">
  // Starts a program and stops it. It is one button, so the focus stays on it.
  import type { LiveRun } from "../live.svelte.ts";
  let { run, onrun, main = false, disabled = false }: { run: LiveRun; onrun: () => void; main?: boolean; disabled?: boolean } = $props();
  let pressed = -Infinity;
  function press() {
    const now = performance.now(), again = now - pressed < 500; // a double click would stop what it just started
    if (again) return;
    pressed = now;
    if (run.busy) run.stop(); else onrun();
  }
</script>

<button class={["button", { main: main && !run.busy }]} disabled={disabled && !run.busy} onclick={press} data-action="run">{run.busy ? "Stop" : "Run"}</button>

<style>
  .button { min-width: 84px }
</style>
