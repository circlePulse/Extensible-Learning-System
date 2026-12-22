<script lang="ts" module>
  export const wide = true; // needs the full width of the page
</script>
<script lang="ts">
  import type { ScreenProps } from "../../engine/app/api.ts";
  import Markdown from "../../engine/app/parts/Markdown.svelte";
  import Stepper from "../../engine/app/parts/Stepper.svelte";
  let { unit, language, act }: ScreenProps = $props();
  let sent = false;
  function step(at: number) {
    if (sent || at !== unit.view.diagram.steps.length - 1) return;
    sent = true;
    act("reach", { step: at });
  }
</script>

{#if unit.view.intro}<div class="intro"><Markdown text={unit.view.intro} /></div>{/if}
<Stepper diagram={unit.view.diagram} code={unit.view.code} {language} onstep={step} />

<style>.intro { margin-bottom: 22px }</style>
