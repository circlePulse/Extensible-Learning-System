<script lang="ts">
  // Leaves out a unit that the course does not insist on. The same button takes it up again.
  let { skipped, onskip }: { skipped: boolean; onskip: (skip: boolean) => Promise<void> } = $props();
  let busy = $state(false);
  async function change() { busy = true; await onskip(!skipped); busy = false; }
</script>

<button aria-disabled={busy} onclick={() => { if (!busy) change(); }} data-action="skip">
  <svg viewBox="0 0 16 16" aria-hidden="true">{#if skipped}<path d="M6 3.500 2.500 7 6 10.500M3 7h6.500a3.500 3.500 0 0 1 0 7H8" />{:else}<path d="m3 3.500 5 4.500-5 4.500zM12.500 3.500v9" />{/if}</svg>{skipped ? "Don't skip it" : "Skip this unit"}
</button>

<style>
  button { display: inline-flex; align-items: center; gap: 8px; min-height: 36px; padding: 0 11px; border: 0; border-radius: 7px; background: none; color: var(--mut); font-size: 15px; font-weight: 560 } button:hover { background: light-dark(#0b10130f, #ffffff12); color: var(--ink) }
  svg { width: 16px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round }
</style>
