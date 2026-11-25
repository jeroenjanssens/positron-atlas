<script lang="ts">
  import type { Atlas } from '../../atlas.svelte';
  import Section from '../Section.svelte';
  import Slider from '../Slider.svelte';
  import Info from '../controls/Info.svelte';
  import Select from '../controls/Select.svelte';
  import NumberInput from '../controls/NumberInput.svelte';
  import FontPicker from '../controls/FontPicker.svelte';

  let { atlas }: { atlas: Atlas } = $props();
</script>

<!-- A2: Label Typography -->
<Section {atlas} id="labelTypography" title="Label typography">
  <!-- Font family picker (D11: bundled + Google Fonts catalogue + installed) -->
  <div class="select">
    <span>Font <Info id="labels.fontFamily" /></span>
    <FontPicker value={atlas.labels.fontFamily ?? ''} ariaLabel="Label font" onchange={(f) => atlas.setLabelOptions({ fontFamily: f })} />
  </div>
  <!-- Base weight (shown as a weight slider) -->
  <Slider label="Font weight" value={atlas.labels.fontWeight ?? 600} min={100} max={900} step={100}
    hint="Base font weight for all labels (100 = thin, 400 = regular, 700 = bold, 900 = black)"
    onchange={(v) => atlas.setLabelOptions({ fontWeight: v })} infoId="labels.fontWeight" />
  <!-- Dynamic weight range -->
  <Slider label="Min weight (small groups)" value={atlas.labels.minFontWeight ?? 400} min={100} max={900} step={100}
    hint="Font weight for the label of the smallest group; smaller groups get lighter labels (like DataMapPlot min_font_weight)"
    onchange={(v) => atlas.setLabelOptions({ minFontWeight: v, maxFontWeight: Math.max(v, atlas.labels.maxFontWeight ?? 700) })}
    infoId="labels.minFontWeight" />
  <Slider label="Max weight (large groups)" value={atlas.labels.maxFontWeight ?? 700} min={100} max={900} step={100}
    hint="Font weight for the label of the largest group; larger groups get heavier labels (like DataMapPlot max_font_weight)"
    onchange={(v) => atlas.setLabelOptions({ maxFontWeight: v, minFontWeight: Math.min(v, atlas.labels.minFontWeight ?? 400) })}
    infoId="labels.maxFontWeight" />
  <!-- Wrap and spacing -->
  <div class="select">
    <span>Wrap width (chars) <Info id="labels.wrapWidth" /></span>
    <NumberInput value={atlas.labels.wrapWidth ?? 9} min={0} max={80} step={1} ariaLabel="Wrap width"
      onchange={(e) => atlas.setLabelOptions({ wrapWidth: Number((e.target as HTMLInputElement).value) })} />
  </div>
  <Slider label="Line spacing" value={atlas.labels.lineSpacing ?? 0.95} min={0.5} max={3} step={0.05}
    hint="Line height multiplier for multi-line labels"
    onchange={(v) => atlas.setLabelOptions({ lineSpacing: v })} infoId="labels.lineSpacing" />
  <!-- Halo / outline -->
  <Slider label="Halo width" value={atlas.labels.haloWidth ?? 10} min={0} max={30}
    hint="Width of the outline/halo drawn behind each label for readability"
    onchange={(v) => atlas.setLabelOptions({ haloWidth: v })} infoId="labels.haloWidth" />
  <div class="select">
    <span>Halo color <Info id="labels.haloColor" /></span>
    <input class="ctrl-color" type="color" value={atlas.labels.haloColor || '#000000'}
      title="Halo color. Leave the default to match the map background."
      onchange={(e) => atlas.setLabelOptions({ haloColor: (e.target as HTMLInputElement).value })} />
    <button class="small" onclick={() => atlas.setLabelOptions({ haloColor: '' })} title="Reset to auto (match map background)">Auto</button>
  </div>
  <!-- Letter case -->
  <div class="select">
    <span>Letter case <Info id="labels.textCase" /></span>
    <Select value={atlas.labels.textCase ?? 'asis'} ariaLabel="Letter case" onchange={(e) => atlas.setLabelOptions({ textCase: (e.target as HTMLSelectElement).value as 'asis' | 'upper' })}>
      <option value="asis">As is</option>
      <option value="upper">UPPERCASE</option>
    </Select>
  </div>
</Section>

<style>
  .ctrl-color {
    width: 32px;
    height: 22px;
    padding: 1px;
    border: 1px solid var(--vscode-input-border, #3c3c3c);
    border-radius: 3px;
    cursor: pointer;
    background: none;
  }
  button.small {
    padding: 2px 8px;
    font-size: 12px;
  }
</style>
