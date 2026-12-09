<script lang="ts">
import type { Atlas } from '../atlas.svelte';
import LabelsSection from './annotate/LabelsSection.svelte';
import TitleOverlaySection from './annotate/TitleOverlaySection.svelte';
import PointAnnotationsSection from './annotate/PointAnnotationsSection.svelte';
import TagsSection from './annotate/TagsSection.svelte';
import BrushSection from './annotate/BrushSection.svelte';
import ShapesSection from './annotate/ShapesSection.svelte';

let { atlas }: { atlas: Atlas } = $props();
</script>

<LabelsSection {atlas} />
<TitleOverlaySection {atlas} />
<PointAnnotationsSection {atlas} />
<TagsSection {atlas} />
<BrushSection {atlas} />
<ShapesSection {atlas} />
