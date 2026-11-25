<script lang="ts">
  import type { Atlas } from '../../atlas.svelte';
  import Section from '../Section.svelte';
  import Checkbox from '../controls/Checkbox.svelte';
  import Info from '../controls/Info.svelte';

  let { atlas }: { atlas: Atlas } = $props();
</script>

<!-- B5: Scale text with zoom -->
<Section {atlas} id="labelScale" title="Label scale">
  <Checkbox
    checked={atlas.labels.scaleTextWithZoom ?? false}
    onchange={(v) => atlas.setLabelOptions({ scaleTextWithZoom: v })}>
    Scale text with zoom <Info id="labels.scaleTextWithZoom" />
  </Checkbox>
  <div class="hint muted">Off: label size stays fixed in pixels (readable at every zoom, like online maps). On: text scales with the data (useful for figure export).</div>
</Section>
