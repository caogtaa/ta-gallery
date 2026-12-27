import type { SceneCameraPreset } from '@shared/harness/compare-engine';

const SCENE_PRESETS: Record<string, SceneCameraPreset> = {
  'splat-workshop': 'splat-workshop',
  'shadow-gym': 'shadow-gym',
  'fog-valley': 'fog-valley',
  'ink-garden': 'ink-garden',
  'npr-stage': 'npr-stage',
  'tarot-card': 'tarot-card',
  'skin-hair-studio': 'skin-hair-studio',
  'silk-cocoon': 'silk-cocoon',
  'post-stage': 'post-stage',
  'terrain-ridge': 'terrain-ridge',
  'foliage-meadow': 'foliage-meadow',
  'nav-arena': 'nav-arena',
  'water-cove': 'water-cove',
  'biolum-bay': 'biolum-bay',
  'gi-gallery': 'gi-gallery',
  'ice-glass-lab': 'ice-glass-lab',
  'rain-court': 'rain-court',
  'rain-glass': 'rain-glass',
  'sky-vista': 'sky-vista',
  'nimbus-cloud': 'nimbus-cloud',
  'vfx-arena': 'vfx-arena',
  'sakura-paint': 'sakura-paint',
  'jfa-water': 'jfa-water',
  'vat-legion': 'vat-legion',
  'slime-garden': 'slime-garden',
};

export const usesAoi = (id: string) => ['npr/face-shadow-lab','rain/character-rain','npr/toon-sss'].includes(id);

export function scenePresetFor(scene: string, ...techniques: string[]): SceneCameraPreset {
  const closeViews = ['water/sunlit-reef', 'foliage/kelp', 'vfx-decals/elastic-reef', 'foliage/luminous-fur', 'water/water-entry', 'vfx-decals/surface-response'];
  if (techniques.some(id => closeViews.includes(id)) && techniques.every(id => !id || closeViews.includes(id))) return 'foliage-revival';
  if (scene === 'foliage-meadow' && techniques.includes('foliage/pixel-art-grass-astra') &&
    techniques.every(id => !id || id === 'foliage/pixel-art-grass' || id === 'foliage/pixel-art-grass-astra')) return 'pixel-ruins';
  if (techniques.includes('foliage/groom-fur') && techniques.every(id => !id || id === 'foliage/groom-fur')) return 'groom-fur';
  if (techniques.includes('foliage/revival') && techniques.every(id => !id || id === 'foliage/revival')) return 'foliage-revival';
  if (techniques.includes('terrain/slab-erosion') && techniques.every(id => !id || id === 'terrain/slab-erosion')) return 'erosion-range';
  const treeViews = ['foliage/solid-leaf-tree', 'foliage/masked-leaf-tree'];
  if (scene === 'foliage-meadow' && techniques.some(id => treeViews.includes(id)) &&
    techniques.every(id => !id || treeViews.includes(id) || id === 'foliage/stylized-tree-foliage')) return 'foliage-tree';
  const landscapes = ['npr/ink-wash'];
  if (scene === 'npr-stage' && techniques.some(id => landscapes.includes(id)) &&
    techniques.every(id => !id || landscapes.includes(id))) return 'ink-landscape';
  if (techniques.some(usesAoi) && techniques.every(id => !id || usesAoi(id))) return 'npr-portrait';
  const printStudios = ['npr/risograph-print', 'npr/copperplate-engraving'];
  if (techniques.some(id => printStudios.includes(id)) && techniques.every(id => !id || printStudios.includes(id))) return 'print-studio';
  if (techniques.includes('npr/glitter-quicksand-card') && techniques.every(id => !id || id === 'npr/glitter-quicksand-card')) return 'tarot-card';
  if (techniques.includes('npr/realistic-sssss-skin-hair') && techniques.every(id => !id || id === 'npr/realistic-sssss-skin-hair')) return 'skin-hair-studio';
  if (techniques.includes('npr/silk-thin-shell-translucency') && techniques.every(id => !id || id === 'npr/silk-thin-shell-translucency')) return 'silk-cocoon';
  if (techniques.includes('gi-reflections/thin-film-chrome') && techniques.every(id => !id || id === 'gi-reflections/thin-film-chrome')) return 'thin-film-chrome';
  if (techniques.includes('gi-reflections/parallax-ice-and-frosted-glass') && techniques.every(id => !id || id === 'gi-reflections/parallax-ice-and-frosted-glass')) return 'ice-glass-lab';
  if (techniques.includes('3dgs/relight-soft-shadows') && techniques.every(id => !id || id === '3dgs/relight-soft-shadows')) return 'splat-relight';
  if (techniques.includes('vfx-decals/force-field-fire') && techniques.every(id => !id || id === 'vfx-decals/force-field-fire')) return 'force-field-fire';
  if (techniques.includes('vfx-decals/silhouette-contour-ripples') && techniques.every(id => !id || id === 'vfx-decals/silhouette-contour-ripples')) return 'contour-ripples';
  if (techniques.includes('vfx-decals/voxelized-particles') && techniques.every(id => !id || id === 'vfx-decals/voxelized-particles')) return 'voxel-particles';
  if (techniques.includes('sky-clouds/sdf-localized-cloud') && techniques.every(id => !id || id === 'sky-clouds/sdf-localized-cloud')) return 'nimbus-cloud';
  if (techniques.includes('rain/rain-on-glass') && techniques.every(id => !id || id === 'rain/rain-on-glass')) return 'rain-glass';
  if (techniques.includes('vfx-decals/vat-instanced-animation') && techniques.every(id => !id || id === 'vfx-decals/vat-instanced-animation')) return 'vat-legion';
  if (techniques.includes('vfx-decals/metaball-slime-jelly') && techniques.every(id => !id || id === 'vfx-decals/metaball-slime-jelly')) return 'slime-garden';
  if (techniques.includes('vfx-decals/jfa-exact-2d-sdf') && techniques.every(id => !id || id === 'vfx-decals/jfa-exact-2d-sdf')) return 'jfa-water';
  if (techniques.includes('vfx-decals/realtime-uv-mesh-painting') && techniques.every(id => !id || id === 'vfx-decals/realtime-uv-mesh-painting')) return 'sakura-paint';
  if (techniques.includes('vfx-decals/black-hole-lensing') && techniques.every(id => !id || id === 'vfx-decals/black-hole-lensing')) return 'black-hole';
  if (techniques.includes('vfx-decals/pixel-campfire') && techniques.every(id => !id || id === 'vfx-decals/pixel-campfire')) return 'pixel-campfire';
  if (techniques.includes('vfx-decals/domain-blend') && techniques.every(id=>!id || id==='vfx-decals/domain-blend')) return 'rain-court';
  if (techniques.includes('fog/tiled-spheres') && techniques.every(id => !id || id === 'fog/tiled-spheres')) return 'fog-garden';
  // Keep both sides on the same camera when inspecting the valley floor.
  if (scene === 'fog-valley' && techniques.includes('fog/interactive-ground-fog')) return 'fog-basin';
  if (scene === 'water-cove' && techniques.includes('water/cascaded-fft-ocean')) return 'open-ocean';
  if (scene === 'water-cove' && techniques.includes('water/wet-foam') && techniques.every(id => !id || id === 'water/wet-foam')) return 'wet-foam';
  if (techniques.includes('water/bioluminescent-wake') && techniques.every(id => !id || id === 'water/bioluminescent-wake')) return 'biolum-bay';
  if (scene === 'water-cove' && techniques.includes('water/tidal-shallows')) return 'tidal-shallows';
  return SCENE_PRESETS[scene] ?? 'shadow-gym';
}

/** Stable, filesystem-friendly slug for a technique id (`shadows/pcf-shadow`). */
export function slugForTech(id: string): string {
  return id.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase();
}
