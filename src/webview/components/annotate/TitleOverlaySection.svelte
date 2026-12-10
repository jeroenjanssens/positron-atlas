<script lang="ts">
import type { Atlas } from '../../atlas.svelte';
import Section from '../Section.svelte';
import Slider from '../Slider.svelte';
import Info from '../controls/Info.svelte';
import FontPicker from '../controls/FontPicker.svelte';
import FileUpload from '../controls/FileUpload.svelte';

let { atlas }: { atlas: Atlas } = $props();

// ---- Title overlay ----
const title = $derived(atlas.titleOverlay);

/** The file name shown next to the Choose image button (last path segment or '…'). */
let logoFileName = $state('');

function onLogoFile(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  logoFileName = file.name;
  const reader = new FileReader();
  reader.onload = () => {
    if (typeof reader.result === 'string') {
      atlas.setTitleOverlay({ logoData: reader.result });
    }
  };
  reader.readAsDataURL(file);
}

function clearLogo() {
  logoFileName = '';
  atlas.setTitleOverlay({ logoData: '' });
}
</script>

<!-- Title / subtitle / logo overlay -->
<Section {atlas} id="titleOverlay" title="Title">
  <label class="select">
    <span>Title <Info id="titleOverlay.title" /></span>
    <input class="text" type="text" placeholder="Map title" value={title.title}
      oninput={(e) => atlas.setTitleOverlay({ title: (e.target as HTMLInputElement).value })} aria-label="Map title" />
  </label>
  <label class="select">
    <span>Subtitle <Info id="titleOverlay.subtitle" /></span>
    <input class="text" type="text" placeholder="Subtitle (optional)" value={title.subtitle}
      oninput={(e) => atlas.setTitleOverlay({ subtitle: (e.target as HTMLInputElement).value })} aria-label="Subtitle" />
  </label>
  <div class="select">
    <span>Font <Info id="titleOverlay.fontFamily" /></span>
    <FontPicker value={title.fontFamily} ariaLabel="Title font" onchange={(f) => atlas.setTitleOverlay({ fontFamily: f })} />
  </div>
  <Slider label="Size" value={title.fontSize} min={10} max={72} format={(v) => `${v}px`}
    hint="Title font size in pixels"
    onchange={(v) => atlas.setTitleOverlay({ fontSize: v })} infoId="titleOverlay.fontSize" />
  <label class="select">
    <span>Color <Info id="titleOverlay.color" /></span>
    <input type="color" class="color" value={title.color || '#cccccc'}
      oninput={(e) => atlas.setTitleOverlay({ color: (e.target as HTMLInputElement).value })} aria-label="Title color" />
  </label>
  <div class="select">
    <span>Logo <Info id="titleOverlay.logo" /></span>
    <FileUpload
      accept="image/*"
      label="Choose image…"
      fileName={title.logoData ? logoFileName : ''}
      emptyLabel="No logo"
      onchange={onLogoFile}
      onclear={clearLogo}
      ariaLabel="Logo image"
    />
  </div>
  {#if title.logoData}
    <div class="logo-preview">
      <img src={title.logoData} alt="Logo preview" style="max-height:40px;max-width:80px;object-fit:contain;" />
    </div>
  {/if}
  {#if title.logoData}
    <Slider label="Logo width" value={title.logoWidth || 48} min={16} max={160} format={(v) => `${v}px`}
      hint="Logo width in pixels (0 = 48 px)"
      onchange={(v) => atlas.setTitleOverlay({ logoWidth: v })} infoId="titleOverlay.logoWidth" />
  {/if}
  {#if !title.title.trim() && !title.subtitle.trim() && !title.logoData}
    <div class="hint muted">Enter a title above, then it appears as an overlay on the map (top left) and is included in PNG exports.</div>
  {/if}
</Section>

<style>
  .logo-preview { display: flex; align-items: center; gap: 8px; margin: 4px 0; }
</style>
