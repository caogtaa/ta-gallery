import type { TechniqueFactory } from '@shared/types/technique';

const DEMO_LOADERS: Record<string, () => Promise<TechniqueFactory>> = {
  // Shadows
  'shadows/blob-shadow': async () => {
    const mod = await import('@categories/shadows/blob-shadow/demo');
    return mod.createBlobShadowRuntime;
  },
  'shadows/planar-shadow': async () => {
    const mod = await import('@categories/shadows/planar-shadow/demo');
    return mod.createPlanarShadowRuntime;
  },
  'shadows/pcf-shadow': async () => {
    const mod = await import('@categories/shadows/pcf-shadow/demo');
    return mod.createPcfShadowRuntime;
  },
  'shadows/pcss-shadow': async () => {
    const mod = await import('@categories/shadows/pcss-shadow/demo');
    return mod.createPcssShadowRuntime;
  },

  // Fog
  'fog/distance-exp-fog': async () => {
    const mod = await import('@categories/fog/distance-exp-fog/demo');
    return mod.createDistanceExpFogRuntime;
  },
  'fog/analytical-height-fog': async () => {
    const mod = await import('@categories/fog/analytical-height-fog/demo');
    return mod.createAnalyticalHeightFogRuntime;
  },
  'fog/raymarched-volumetric-fog': async () => {
    const mod = await import('@categories/fog/raymarched-volumetric-fog/demo');
    return mod.createRaymarchedVolumetricFogRuntime;
  },
  'fog/froxel-volumetric-fog': async () => {
    const mod = await import('@categories/fog/froxel-volumetric-fog/demo');
    return mod.createFroxelVolumetricFogRuntime;
  },

  // NPR
  'npr/matcap-stylized': async () => {
    const mod = await import('@categories/npr/matcap-stylized/demo');
    return mod.createMatCapStylizedRuntime;
  },
  'npr/cel-toon-ramp': async () => {
    const mod = await import('@categories/npr/cel-toon-ramp/demo');
    return mod.createCelToonRampRuntime;
  },
  'npr/inverted-hull-outline': async () => {
    const mod = await import('@categories/npr/inverted-hull-outline/demo');
    return mod.createInvertedHullOutlineRuntime;
  },
  'npr/hatching-halftone': async () => {
    const mod = await import('@categories/npr/hatching-halftone/demo');
    return mod.createHatchingHalftoneRuntime;
  },
  'npr/anime-character-npr': async () => {
    const mod = await import('@categories/npr/anime-character-npr/demo');
    return mod.createAnimeCharacterNprRuntime;
  },
  'npr/screen-space-outline': async () => {
    const mod = await import('@categories/npr/screen-space-outline/demo');
    return mod.createScreenSpaceOutlineRuntime;
  },
  'npr/kuwahara-painterly': async () => {
    const mod = await import('@categories/npr/kuwahara-painterly/demo');
    return mod.createKuwaharaPainterlyRuntime;
  },
};

export function hasWebDemo(id: string): boolean {
  return id in DEMO_LOADERS;
}

export async function loadTechniqueFactory(id: string): Promise<TechniqueFactory | null> {
  const loader = DEMO_LOADERS[id];
  if (!loader) return null;
  return loader();
}
