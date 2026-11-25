<script lang="ts">
  import type { Atlas } from '../atlas.svelte';
  import LabelsSection from './annotate/LabelsSection.svelte';
  import LabelTypographySection from './annotate/LabelTypographySection.svelte';
  import LabelHighlightsSection from './annotate/LabelHighlightsSection.svelte';
  import LabelPositionsSection from './annotate/LabelPositionsSection.svelte';
  import LabelScaleSection from './annotate/LabelScaleSection.svelte';
  import TitleOverlaySection from './annotate/TitleOverlaySection.svelte';
  import PointAnnotationsSection from './annotate/PointAnnotationsSection.svelte';
  import TagsSection from './annotate/TagsSection.svelte';
  import BrushSection from './annotate/BrushSection.svelte';
  import ShapesSection from './annotate/ShapesSection.svelte';

  let { atlas }: { atlas: Atlas } = $props();
</script>

<LabelsSection {atlas} />
<LabelTypographySection {atlas} />
<LabelHighlightsSection {atlas} />
<LabelPositionsSection {atlas} />
<LabelScaleSection {atlas} />
<TitleOverlaySection {atlas} />
<PointAnnotationsSection {atlas} />
<TagsSection {atlas} />
<BrushSection {atlas} />
<ShapesSection {atlas} />
