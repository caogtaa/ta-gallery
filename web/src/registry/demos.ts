import type { ValleyLayout } from '@shared/scenes/fog-valley';
import type { TechniqueFactory } from '@shared/types/technique';

const DEMO_LOADERS: Record<string, (valley: ValleyLayout) => Promise<TechniqueFactory>> = {
  '3dgs/sdf-splat': async () => {
    const mod = await import('@categories/3dgs/sdf-splat/demo');
    const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
    return () => mod.createRuntime(adapter);
  },
  '3dgs/relight-soft-shadows': async () => {
    const mod = await import('@categories/3dgs/relight-soft-shadows/demo');
    return mod.createRelightSoftShadowsRuntime;
  },
  'water/sunlit-reef': async () => (await import('@categories/water/sunlit-reef/demo')).createRuntime,
  'foliage/kelp': async () => {
    const mod = await import('@categories/foliage/kelp/demo');
    const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
    return () => mod.createRuntime(adapter);
  },
  'vfx-decals/elastic-reef': async () => (await import('@categories/vfx-decals/elastic-reef/demo')).createRuntime,
  'foliage/luminous-fur': async () => (await import('@categories/foliage/luminous-fur/demo')).createRuntime,
  'foliage/groom-fur': async () => (await import('@categories/foliage/groom-fur/demo')).createGroomFurRuntime,
  'water/water-entry': async () => (await import('@categories/water/water-entry/demo')).createRuntime,
  'vfx-decals/surface-response': async () => (await import('@categories/vfx-decals/surface-response/demo')).createRuntime,
  'fog/tiled-spheres': async () => {
    const mod = await import('@categories/fog/tiled-spheres/demo');
    const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
    const garden = await mod.loadGarden();
    return () => mod.createRuntime(adapter,garden);
  },
  'npr/stylized-multibuffer-pipeline': async () => {
    const mod = await import('@categories/npr/stylized-multibuffer-pipeline/demo');
    const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
    return () => mod.createRuntime(adapter);
  },
  'vfx-decals/gpu-compute-particles': async () => {
    const mod = await import('@categories/vfx-decals/gpu-compute-particles/demo');
    const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
    return () => mod.createRuntime(adapter);
  },
  'vfx-decals/mesh-embers': async () => {
    const mod = await import('@categories/vfx-decals/mesh-embers/demo');
    const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
    return () => mod.createRuntime(adapter);
  },
  'foliage/sliding-trails': async () => (await import('@categories/foliage/sliding-trails/demo')).createRuntime,
  'foliage/shell-moss': async () => (await import('@categories/foliage/shell-moss/demo')).createRuntime,
  'foliage/revival': async () => {
    const mod = await import('@categories/foliage/revival/demo');
    const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
    return () => mod.createRuntime(adapter);
  },
  'foliage/gpu-brush': async () => {
    const mod = await import('@categories/foliage/gpu-brush/demo');
    const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
    return () => mod.createRuntime(adapter);
  },
  'vfx-decals/stateless-vortex': async () => (await import('@categories/vfx-decals/stateless-vortex/demo')).createRuntime,
  'terrain/slab-erosion': async () => {
    const mod = await import('@categories/terrain/slab-erosion/demo');
    const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
    return () => mod.createRuntime(adapter);
  },
  'water/river-transport': async () => (await import('@categories/water/river-transport/demo')).createRuntime,
  'post-processing/depth-cost': async () => (await import('@categories/post-processing/depth-cost/demo')).createRuntime,
  'rain/character-rain': async () => (await import('@categories/rain/character-rain/demo')).createRuntime,
  'npr/toon-sss': async () => (await import('@categories/npr/toon-sss/demo')).createRuntime,
  'npr/nylon-weave': async () => (await import('@categories/npr/nylon-weave/demo')).createRuntime,
  'vfx-decals/domain-blend': async () => (await import('@categories/vfx-decals/domain-blend/demo')).createRuntime,
  'vfx-decals/compute-blocks': async () => {
    const mod=await import('@categories/vfx-decals/compute-blocks/demo');
    const adapter=await navigator.gpu?.requestAdapter().catch(()=>null);
    return ()=>mod.createRuntime(adapter);
  },
  'gi-reflections/lightmap-cycle': async () => (await import('@categories/gi-reflections/lightmap-cycle/demo')).createRuntime,
  'gi-reflections/probe-cycle': async () => (await import('@categories/gi-reflections/probe-cycle/demo')).createRuntime,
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
  'fog/interactive-ground-fog': async () => {
    const mod = await import('@categories/fog/interactive-ground-fog/demo');
    return mod.createInteractiveGroundFogRuntime;
  },
  'fog/distance-exp-fog': async (valley) => {
    const mod = await import('@categories/fog/distance-exp-fog/demo');
    return () => mod.createDistanceExpFogRuntime(valley);
  },
  'fog/analytical-height-fog': async (valley) => {
    const mod = await import('@categories/fog/analytical-height-fog/demo');
    return () => mod.createAnalyticalHeightFogRuntime(valley);
  },
  'fog/raymarched-volumetric-fog': async (valley) => {
    const mod = await import('@categories/fog/raymarched-volumetric-fog/demo');
    return () => mod.createRaymarchedVolumetricFogRuntime(valley);
  },
  'fog/temporal-froxel': async (valley) => {
    const mod = await import('@categories/fog/temporal-froxel/demo');
    const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
    return () => mod.createRuntime(adapter, valley);
  },
  'fog/froxel-volumetric-fog': async (valley) => {
    const mod = await import('@categories/fog/froxel-volumetric-fog/demo');
    return () => mod.createFroxelVolumetricFogRuntime(valley);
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
  'npr/face-shadow-lab': async () => {
    const mod = await import('@categories/npr/face-shadow-lab/demo');
    return mod.createFaceShadowRuntime;
  },
  'npr/anime-character-npr': async () => {
    const mod = await import('@categories/npr/anime-character-npr/demo');
    return mod.createAnimeCharacterNprRuntime;
  },
  'npr/screen-space-outline': async () => {
    const mod = await import('@categories/npr/screen-space-outline/demo');
    return mod.createScreenSpaceOutlineRuntime;
  },
  'showcases/color-ink': async () => (await import('@categories/showcases/color-ink/demo')).createRuntime,
  'npr/ink-wash': async () => {
    const mod = await import('@categories/npr/ink-wash/demo');
    return mod.createInkWashRuntime;
  },
  'npr/kuwahara-painterly': async () => {
    const mod = await import('@categories/npr/kuwahara-painterly/demo');
    return mod.createKuwaharaPainterlyRuntime;
  },
  'npr/risograph-print': async () => {
    const mod = await import('@categories/npr/risograph-print/demo');
    return mod.createRisographPrintRuntime;
  },
  'npr/copperplate-engraving': async () => {
    const mod = await import('@categories/npr/copperplate-engraving/demo');
    return mod.createCopperplateEngravingRuntime;
  },
  'npr/glitter-quicksand-card': async () => {
    const mod = await import('@categories/npr/glitter-quicksand-card/demo');
    return mod.createGlitterQuicksandCardRuntime;
  },
  'npr/realistic-sssss-skin-hair': async () => {
    const mod = await import('@categories/npr/realistic-sssss-skin-hair/demo');
    return mod.createRealisticSssssSkinHairRuntime;
  },
  'npr/silk-thin-shell-translucency': async () => {
    const mod = await import('@categories/npr/silk-thin-shell-translucency/demo');
    return mod.createSilkThinShellTranslucencyRuntime;
  },
  'npr/surface-stable-fractal-dither': async () => {
    const mod = await import('@categories/npr/surface-stable-fractal-dither/demo');
    return mod.createSurfaceStableFractalDitherRuntime;
  },

  // Post-Processing
  'post-processing/tonemapping-lut': async () => {
    const mod = await import('@categories/post-processing/tonemapping-lut/demo');
    return mod.createTonemappingLutRuntime;
  },
  'post-processing/dual-kawase-bloom': async () => {
    const mod = await import('@categories/post-processing/dual-kawase-bloom/demo');
    return mod.createDualKawaseBloomRuntime;
  },
  'post-processing/ssao-gtao': async () => {
    const mod = await import('@categories/post-processing/ssao-gtao/demo');
    return mod.createSsaoGtaoRuntime;
  },
  'post-processing/image-blur': async () => {
    const mod = await import('@categories/post-processing/image-blur/demo');
    return mod.createImageBlurRuntime;
  },
  'post-processing/glitch-art': async () => {
    const mod = await import('@categories/post-processing/glitch-art/demo');
    return mod.createGlitchArtRuntime;
  },
  'post-processing/pixelize': async () => {
    const mod = await import('@categories/post-processing/pixelize/demo');
    return mod.createPixelizeRuntime;
  },
  'post-processing/edge-detection': async () => {
    const mod = await import('@categories/post-processing/edge-detection/demo');
    return mod.createEdgeDetectionRuntime;
  },
  'post-processing/vignette': async () => {
    const mod = await import('@categories/post-processing/vignette/demo');
    return mod.createVignetteRuntime;
  },
  'post-processing/xdog-flow-edges': async () => {
    const mod = await import('@categories/post-processing/xdog-flow-edges/demo');
    return mod.createXdogFlowEdgesRuntime;
  },
  'post-processing/ascii-and-bayer-dither': async () => {
    const mod = await import('@categories/post-processing/ascii-and-bayer-dither/demo');
    return mod.createAsciiAndBayerDitherRuntime;
  },
  'post-processing/fxaa-smaa-aa': async () => {
    const mod = await import('@categories/post-processing/fxaa-smaa-aa/demo');
    return mod.createFxaaSmaaAaRuntime;
  },

  // Terrain
  'terrain/linear-splatmap': async () => {
    const mod = await import('@categories/terrain/linear-splatmap/demo');
    return mod.createLinearSplatmapRuntime;
  },
  'terrain/height-blend-terrain': async () => {
    const mod = await import('@categories/terrain/height-blend-terrain/demo');
    return mod.createHeightBlendTerrainRuntime;
  },
  'terrain/triplanar-cliff-terrain': async () => {
    const mod = await import('@categories/terrain/triplanar-cliff-terrain/demo');
    return mod.createTriplanarCliffTerrainRuntime;
  },
  'terrain/stochastic-antitiling': async () => {
    const mod = await import('@categories/terrain/stochastic-antitiling/demo');
    return mod.createStochasticAntitilingRuntime;
  },
  'terrain/gpu-clipmap-cdlod': async () => {
    const mod = await import('@categories/terrain/gpu-clipmap-cdlod/demo');
    return mod.createGpuClipmapCdlodRuntime;
  },

  // Foliage
  'foliage/alpha-card-grass': async () => {
    const mod = await import('@categories/foliage/alpha-card-grass/demo');
    return mod.createAlphaCardGrassRuntime;
  },
  'foliage/procedural-grass': async () => {
    const mod = await import('@categories/foliage/procedural-grass/demo');
    const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
    return () => mod.createProceduralGrassRuntime(adapter);
  },
  'foliage/instanced-blade-grass': async () => {
    const mod = await import('@categories/foliage/instanced-blade-grass/demo');
    return mod.createInstancedBladeGrassRuntime;
  },
  'foliage/interactive-trampling-wind': async () => {
    const mod = await import('@categories/foliage/interactive-trampling-wind/demo');
    return mod.createInteractiveTramplingWindRuntime;
  },
  'foliage/masked-leaf-tree': async () => {
    const mod = await import('@categories/foliage/masked-leaf-tree/demo');
    return mod.loadMaskedLeafTree();
  },
  'foliage/round-tuft-grass': async () => {
    const mod = await import('@categories/foliage/round-tuft-grass/demo');
    return mod.createRoundTuftGrassRuntime;
  },
  'foliage/ghibli-grass': async () => {
    const mod = await import('@categories/foliage/ghibli-grass/demo');
    return mod.createGhibliGrassRuntime;
  },
  'foliage/solid-leaf-tree': async () => {
    const mod = await import('@categories/foliage/solid-leaf-tree/demo');
    return mod.createSolidLeafTreeRuntime;
  },
  'foliage/stylized-tree-foliage': async () => {
    const mod = await import('@categories/foliage/stylized-tree-foliage/demo');
    return mod.createStylizedTreeFoliageRuntime;
  },
  'foliage/pixel-art-grass-astra': async () => {
    const mod = await import('@categories/foliage/pixel-art-grass-astra/demo');
    return mod.createAstraGrassRuntime;
  },
  'foliage/pixel-art-grass': async () => {
    const mod = await import('@categories/foliage/pixel-art-grass/demo');
    return mod.createPixelArtGrassRuntime;
  },
  'foliage/foliage-lod-impostor': async () => {
    const mod = await import('@categories/foliage/foliage-lod-impostor/demo');
    return mod.createFoliageLodImpostorRuntime;
  },

  // Navigation & Avoidance
  'navigation/grid-astar-jps': async () => {
    const mod = await import('@categories/navigation/grid-astar-jps/demo');
    return mod.createGridAstarJpsRuntime;
  },
  'navigation/navmesh-funnel': async () => {
    const mod = await import('@categories/navigation/navmesh-funnel/demo');
    return mod.createNavMeshFunnelRuntime;
  },
  'navigation/flow-field-crowd': async () => {
    const mod = await import('@categories/navigation/flow-field-crowd/demo');
    return mod.createFlowFieldCrowdRuntime;
  },
  'navigation/context-steering-boids': async () => {
    const mod = await import('@categories/navigation/context-steering-boids/demo');
    return mod.createContextSteeringBoidsRuntime;
  },
  'navigation/orca-rvo2-avoidance': async () => {
    const mod = await import('@categories/navigation/orca-rvo2-avoidance/demo');
    return mod.createOrcaRvo2AvoidanceRuntime;
  },

  // Water & Fluid Simulation
  'water/mobile-fresnel-water': async () => {
    const mod = await import('@categories/water/mobile-fresnel-water/demo');
    return mod.createMobileFresnelWaterRuntime;
  },
  'water/wind-waker-toon-water': async () => {
    const mod = await import('@categories/water/wind-waker-toon-water/demo');
    return mod.createWindWakerToonWaterRuntime;
  },
  'water/depth-refraction-caustics': async () => {
    const mod = await import('@categories/water/depth-refraction-caustics/demo');
    return mod.createDepthRefractionCausticsRuntime;
  },
  'water/gerstner-planar-ocean': async () => {
    const mod = await import('@categories/water/gerstner-planar-ocean/demo');
    return mod.createGerstnerPlanarOceanRuntime;
  },
  'water/cascaded-fft-ocean': async () => {
    const mod = await import('@categories/water/cascaded-fft-ocean/demo');
    const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
    return () => mod.createOceanRuntime(adapter);
  },
  'water/projected-grid-ocean': async () => {
    const mod = await import('@categories/water/projected-grid-ocean/demo');
    return mod.createProjectedGridOceanRuntime;
  },
  'water/underwater-transition': async () => {
    const mod = await import('@categories/water/underwater-transition/demo');
    return mod.createUnderwaterTransitionRuntime;
  },
  'water/wet-foam': async () => {
    const mod = await import('@categories/water/wet-foam/demo');
    return mod.createWetFoamRuntime;
  },
  'water/bioluminescent-wake': async () => {
    const mod = await import('@categories/water/bioluminescent-wake/demo');
    return mod.createBioluminescentWakeRuntime;
  },
  'water/tidal-shallows': async () => {
    const mod = await import('@categories/water/tidal-shallows/demo');
    return mod.createTidalShallows;
  },
  'water/shallow-water-ripples': async () => {
    const mod = await import('@categories/water/shallow-water-ripples/demo');
    return mod.createShallowWaterRipplesRuntime;
  },
  'water/eulerian-navier-stokes': async () => {
    const mod = await import('@categories/water/eulerian-navier-stokes/demo');
    return mod.createEulerianNavierStokesRuntime;
  },

  // Reflections & Global Illumination
  'gi-reflections/thin-film-chrome': async () => {
    const mod = await import('@categories/gi-reflections/thin-film-chrome/demo');
    return mod.createThinFilmChromeRuntime;
  },
  'gi-reflections/parallax-ice-and-frosted-glass': async () => {
    const mod = await import('@categories/gi-reflections/parallax-ice-and-frosted-glass/demo');
    return mod.createParallaxIceAndFrostedGlassRuntime;
  },
  'gi-reflections/box-projected-cubemap': async () => {
    const mod = await import('@categories/gi-reflections/box-projected-cubemap/demo');
    return mod.createBoxProjectedCubemapRuntime;
  },
  'gi-reflections/spherical-harmonics-gi': async () => {
    const mod = await import('@categories/gi-reflections/spherical-harmonics-gi/demo');
    return mod.createSphericalHarmonicsGiRuntime;
  },
  'gi-reflections/specular-ibl-splitsum': async () => {
    const mod = await import('@categories/gi-reflections/specular-ibl-splitsum/demo');
    return mod.createSpecularIblSplitsumRuntime;
  },
  'gi-reflections/screen-space-reflections': async () => {
    const mod = await import('@categories/gi-reflections/screen-space-reflections/demo');
    return mod.createScreenSpaceReflectionsRuntime;
  },
  'gi-reflections/screen-space-gi': async () => {
    const mod = await import('@categories/gi-reflections/screen-space-gi/demo');
    return mod.createScreenSpaceGiRuntime;
  },

  // Sky, Atmosphere & Volumetric Clouds
  'sky-clouds/procedural-gradient-sky': async () => {
    const mod = await import('@categories/sky-clouds/procedural-gradient-sky/demo');
    return mod.createProceduralGradientSkyRuntime;
  },
  'sky-clouds/rayleigh-mie-sky': async () => {
    const mod = await import('@categories/sky-clouds/rayleigh-mie-sky/demo');
    return mod.createRayleighMieSkyRuntime;
  },
  'sky-clouds/hillaire-atmosphere-lut': async () => {
    const mod = await import('@categories/sky-clouds/hillaire-atmosphere-lut/demo');
    return mod.createHillaireAtmosphereLutRuntime;
  },
  'sky-clouds/billboard-parallax-clouds': async () => {
    const mod = await import('@categories/sky-clouds/billboard-parallax-clouds/demo');
    return mod.createBillboardParallaxCloudsRuntime;
  },
  'sky-clouds/volumetric-raymarched-clouds': async () => {
    const mod = await import('@categories/sky-clouds/volumetric-raymarched-clouds/demo');
    return mod.createVolumetricRaymarchedCloudsRuntime;
  },
  'sky-clouds/sdf-localized-cloud': async () => {
    const mod = await import('@categories/sky-clouds/sdf-localized-cloud/demo');
    return mod.createSdfLocalizedCloudRuntime;
  },

  // VFX, Particles & Decals
  'rain/streak-splash': async () => (await import('@categories/rain/streak-splash/demo')).createRuntime,
  'rain/wet-pavement': async () => (await import('@categories/rain/wet-pavement/demo')).createRuntime,
  'rain/pixel-rain': async () => (await import('@categories/rain/pixel-rain/demo')).createRuntime,
  'rain/rain-on-glass': async () => {
    const mod = await import('@categories/rain/rain-on-glass/demo');
    return mod.createRainOnGlassRuntime;
  },
  'vfx-decals/black-hole-lensing': async () => {
    const mod = await import('@categories/vfx-decals/black-hole-lensing/demo');
    return mod.createBlackHoleLensingRuntime;
  },
  'vfx-decals/realtime-uv-mesh-painting': async () => {
    const mod = await import('@categories/vfx-decals/realtime-uv-mesh-painting/demo');
    return mod.createRealtimeUvMeshPaintingRuntime;
  },
  'vfx-decals/jfa-exact-2d-sdf': async () => {
    const mod = await import('@categories/vfx-decals/jfa-exact-2d-sdf/demo');
    return mod.createJfaExact2dSdfRuntime;
  },
  'vfx-decals/vat-instanced-animation': async () => {
    const mod = await import('@categories/vfx-decals/vat-instanced-animation/demo');
    return mod.createVatInstancedAnimationRuntime;
  },
  'vfx-decals/metaball-slime-jelly': async () => {
    const mod = await import('@categories/vfx-decals/metaball-slime-jelly/demo');
    return mod.createMetaballSlimeJellyRuntime;
  },
  'vfx-decals/silhouette-contour-ripples': async () => {
    const mod = await import('@categories/vfx-decals/silhouette-contour-ripples/demo');
    return mod.createSilhouetteContourRipplesRuntime;
  },
  'vfx-decals/voxelized-particles': async () => {
    const mod = await import('@categories/vfx-decals/voxelized-particles/demo');
    const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
    return () => mod.createRuntime(adapter);
  },
  'vfx-decals/force-field-fire': async () => {
    const mod = await import('@categories/vfx-decals/force-field-fire/demo');
    const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
    return () => mod.createRuntime(adapter);
  },
  'vfx-decals/pixel-campfire': async () => {
    const mod = await import('@categories/vfx-decals/pixel-campfire/demo');
    return mod.createPixelCampfireRuntime;
  },
  'vfx-decals/fluid-fire': async () => {
    const mod = await import('@categories/vfx-decals/fluid-fire/demo');
    return mod.createFluidFireRuntime;
  },
  'vfx-decals/soft-particles': async () => {
    const mod = await import('@categories/vfx-decals/soft-particles/demo');
    return mod.createSoftParticlesRuntime;
  },
  'vfx-decals/flipbook': async () => {
    const mod = await import('@categories/vfx-decals/flipbook/demo');
    return mod.createFlipbookRuntime;
  },
  'vfx-decals/flipbook-motion-vector': async () => {
    const mod = await import('@categories/vfx-decals/flipbook-motion-vector/demo');
    return mod.createFlipbookMotionVectorRuntime;
  },
  'vfx-decals/dissolve-burn-edge': async () => {
    const mod = await import('@categories/vfx-decals/dissolve-burn-edge/demo');
    return mod.createDissolveBurnEdgeRuntime;
  },
  'vfx-decals/heat-refraction-distortion': async () => {
    const mod = await import('@categories/vfx-decals/heat-refraction-distortion/demo');
    return mod.createHeatRefractionDistortionRuntime;
  },
  'vfx-decals/screen-space-decals': async () => {
    const mod = await import('@categories/vfx-decals/screen-space-decals/demo');
    return mod.createScreenSpaceDecalsRuntime;
  },
};

export function hasWebDemo(id: string): boolean {
  return id in DEMO_LOADERS;
}

export async function loadTechniqueFactory(id: string, valley: ValleyLayout = 'grove'): Promise<TechniqueFactory | null> {
  const loader = DEMO_LOADERS[id];
  if (!loader) return null;
  return loader(valley);
}
