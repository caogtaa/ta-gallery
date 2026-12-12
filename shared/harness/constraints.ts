import type { GlobalConstraints } from '../types/technique';

export const DEFAULT_CONSTRAINTS: GlobalConstraints = {
  shadowMapSize: 1024,
  qualityTier: 'medium',
  lightAzimuthDeg: 38,
  lightElevationDeg: 44,
  animate: true,
  showWireframe: false,
  nprCharacter: 'auto',
  nprLocomotion: 'patrol',
  nprGait: 'walk',
  navScenario: 'chokepoint-clash',
  navAgentCount: 100,
  navDynamicObstacle: false,
};

export const SCENE_DEFAULT_LIGHTING: Record<string, Pick<GlobalConstraints, 'lightAzimuthDeg' | 'lightElevationDeg'>> = {
  'shadow-gym': {
    lightAzimuthDeg: 38,
    lightElevationDeg: 44,
  },
  'fog-valley': {
    // Low sun shining forward-right THROUGH the viaduct arches toward the camera for dramatic God Rays
    lightAzimuthDeg: -162,
    lightElevationDeg: 22,
  },
  'npr-stage': {
    // Warm 3/4 key light illuminating character face/body and courtyard props cleanly
    lightAzimuthDeg: 42,
    lightElevationDeg: 38,
  },
  'post-stage': {
    // Sculpted gallery key light accentuating AO crevices and chrome highlights
    lightAzimuthDeg: 34,
    lightElevationDeg: 48,
  },
  'terrain-ridge': {
    // Golden-hour 3/4 sun raking across right sheer cliff strata and foreground cobble road
    lightAzimuthDeg: -48,
    lightElevationDeg: 34,
  },
  'foliage-meadow': {
    // Warm golden backlit afternoon sun for grass wind sheen & translucent canopy SSS rim!
    lightAzimuthDeg: -138,
    lightElevationDeg: 28,
  },
  'nav-arena': {
    // Crisp high-angle tactical studio lighting so agent velocity vectors and overlays read clearly
    lightAzimuthDeg: 32,
    lightElevationDeg: 62,
  },
  'water-cove': {
    // Golden backlit coastal sun gleaming across the water surface toward the camera
    lightAzimuthDeg: -148,
    lightElevationDeg: 28,
  },
  'gi-gallery': {
    // Raking warm atrium sunlight illuminating crimson left wall & casting deep shadow pockets for GI bounce
    lightAzimuthDeg: 48,
    lightElevationDeg: 46,
  },
  'sky-vista': {
    // Golden-hour sun ahead right-of-center above the distant alpine saddle for Rayleigh/Mie sunset & silver-lining clouds
    lightAzimuthDeg: 162,
    lightElevationDeg: 11,
  },
  'vfx-arena': {
    // Dramatic 3/4 twilight sanctum key light sculpting stepped stone altar & glowing VFX silhouettes
    lightAzimuthDeg: 38,
    lightElevationDeg: 42,
  },
};

export interface ConstraintPreset {
  id: string;
  label: string;
  description: string;
  label_en?: string;
  description_en?: string;
  patch: Partial<GlobalConstraints>;
}

export const CONSTRAINT_PRESETS: ConstraintPreset[] = [
  {
    id: 'mobile-low',
    label: '中低端手游',
    description: '512 ShadowMap · 低采样档位（快速暴露分辨率锯齿与噪点）',
    label_en: 'Budget mobile',
    description_en: '512 shadow map · low sampling tier (quickly exposes resolution aliasing and noise)',
    patch: { shadowMapSize: 512, qualityTier: 'low' },
  },
  {
    id: 'mobile-mid',
    label: '主流移动机',
    description: '1024 ShadowMap · 中采样档位',
    label_en: 'Mainstream mobile',
    description_en: '1024 shadow map · medium sampling tier',
    patch: { shadowMapSize: 1024, qualityTier: 'medium' },
  },
  {
    id: 'desktop-high',
    label: 'PC / 主机高配',
    description: '2048 ShadowMap · 高采样档位',
    label_en: 'High-end PC / console',
    description_en: '2048 shadow map · high sampling tier',
    patch: { shadowMapSize: 2048, qualityTier: 'high' },
  },
  {
    id: 'extreme-low',
    label: '极限 256 压力',
    description: '256 ShadowMap · 用于直观观察锯齿与滤波半径放大效应',
    label_en: 'Extreme 256 stress',
    description_en: '256 shadow map · for seeing aliasing and magnified filter radius up close',
    patch: { shadowMapSize: 256, qualityTier: 'low' },
  },
];
