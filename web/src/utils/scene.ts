import type { SceneCameraPreset } from '@shared/harness/compare-engine';

const SCENE_PRESETS: Record<string, SceneCameraPreset> = {
  'shadow-gym': 'shadow-gym',
  'fog-valley': 'fog-valley',
  'npr-stage': 'npr-stage',
  'post-stage': 'post-stage',
  'terrain-ridge': 'terrain-ridge',
  'foliage-meadow': 'foliage-meadow',
  'nav-arena': 'nav-arena',
  'water-cove': 'water-cove',
  'gi-gallery': 'gi-gallery',
  'sky-vista': 'sky-vista',
  'vfx-arena': 'vfx-arena',
};

export function scenePresetFor(scene: string): SceneCameraPreset {
  return SCENE_PRESETS[scene] ?? 'shadow-gym';
}

/** Stable, filesystem-friendly slug for a technique id (`shadows/pcf-shadow`). */
export function slugForTech(id: string): string {
  return id.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase();
}
