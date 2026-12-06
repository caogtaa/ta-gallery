/** One representative, visually legible demo per field — used for the cover plates. */
export const CATEGORY_COVER_TECH: Record<string, string> = {
  fog: 'fog/raymarched-volumetric-fog',
  foliage: 'foliage/instanced-blade-grass',
  'gi-reflections': 'gi-reflections/screen-space-reflections',
  navigation: 'navigation/flow-field-crowd',
  npr: 'npr/anime-character-npr',
  'post-processing': 'post-processing/dual-kawase-bloom',
  shadows: 'shadows/pcf-shadow',
  'sky-clouds': 'sky-clouds/billboard-parallax-clouds',
  terrain: 'terrain/triplanar-cliff-terrain',
  water: 'water/gerstner-planar-ocean',
};

/** Compact English labels for the category index (full names live in the catalog). */
export const CATEGORY_SHORT_EN: Record<string, string> = {
  fog: 'FOG & ATMOSPHERE',
  foliage: 'FOLIAGE & GRASS',
  'gi-reflections': 'REFLECTIONS & GI',
  navigation: 'NAVIGATION & AVOIDANCE',
  npr: 'NON-PHOTOREALISTIC RENDERING',
  'post-processing': 'POST-PROCESSING & HDR',
  shadows: 'SHADOW RENDERING',
  'sky-clouds': 'SKY & VOLUMETRIC CLOUDS',
  terrain: 'TERRAIN & LANDSCAPE LOD',
  water: 'WATER & FLUIDS',
};

/** Short, plain-language descriptions for the top-level index. */
export const CATEGORY_BLURB: Record<string, string> = {
  fog: '从一层薄雾，到能看见光柱的体积雾。',
  foliage: '草怎么长、树怎么透光，以及别再乱用 discard。',
  'gi-reflections': '反射都是假的，只是有些假得看不出来。',
  navigation: '一百个人同时挤过一扇门，还不互相撞上。',
  npr: '描边、色阶、网点，把三维画面画成二维。',
  'post-processing': '辉光、景深、抗锯齿，画面交付前的最后一公里。',
  shadows: '从脚下一团假影子，到能动的虚拟阴影贴图。',
  'sky-clouds': '一层渐变天空，或一整套会散射的大气。',
  terrain: '把两张贴图之间的接缝，藏进石头缝里。',
  water: '算出来的反光，和真正起伏的几何海浪。',
};

export interface CuratedCompare {
  id: string;
  kicker: string;
  title: string;
  note: string;
  leftId: string;
  rightId: string;
  leftLabel: string;
  rightLabel: string;
}

export const CURATED_COMPARES: CuratedCompare[] = [
  {
    id: 'shadow-hardness',
    kicker: '阴影 / 软硬',
    title: 'Planar 与 PCF',
    note: '一个把影子投在平面上，一个在阴影贴图里多点采样。差的是边缘，也是每帧的采样次数。',
    leftId: 'shadows/planar-shadow',
    rightId: 'shadows/pcf-shadow',
    leftLabel: 'Planar',
    rightLabel: 'PCF',
  },
  {
    id: 'outline-methods',
    kicker: 'NPR / 描边',
    title: '法线外扩与屏幕空间',
    note: '沿法线把模型再画一遍，便宜，但遇到硬边会裂；在屏幕上找深度与法线突变，稳，但要多几张 RT。',
    leftId: 'npr/inverted-hull-outline',
    rightId: 'npr/screen-space-outline',
    leftLabel: '法线外扩',
    rightLabel: '屏幕空间',
  },
  {
    id: 'water-honesty',
    kicker: '水面 / 真假',
    title: 'Fresnel 与 Gerstner',
    note: '一个是移动端算出来的反光，一个是真正会起伏、会改变法线的几何海浪。',
    leftId: 'water/mobile-fresnel-water',
    rightId: 'water/gerstner-planar-ocean',
    leftLabel: 'Fresnel',
    rightLabel: 'Gerstner',
  },
];

export const CATEGORY_QUICK_COMPARES: Record<string, Array<{ label: string; leftId: string; rightId: string }>> = {
  shadows: [
    { label: '硬边 Planar vs 软边 PCF', leftId: 'shadows/planar-shadow', rightId: 'shadows/pcf-shadow' },
    { label: 'PCF vs 接触硬化 PCSS', leftId: 'shadows/pcf-shadow', rightId: 'shadows/pcss-shadow' },
  ],
  fog: [
    { label: '距离雾 vs 高度雾', leftId: 'fog/distance-exp-fog', rightId: 'fog/analytical-height-fog' },
    { label: '光线步进 vs Froxel 体积雾', leftId: 'fog/raymarched-volumetric-fog', rightId: 'fog/froxel-volumetric-fog' },
  ],
  npr: [
    { label: '法线外扩 vs 屏幕空间描边', leftId: 'npr/inverted-hull-outline', rightId: 'npr/screen-space-outline' },
    { label: '赛璐璐角色 vs 油画滤镜', leftId: 'npr/anime-character-npr', rightId: 'npr/kuwahara-painterly' },
  ],
  'post-processing': [
    { label: '色调映射 vs 双重 Kawase 辉光', leftId: 'post-processing/tonemapping-lut', rightId: 'post-processing/dual-kawase-bloom' },
    { label: 'SSAO/GTAO vs Bokeh 景深', leftId: 'post-processing/ssao-gtao', rightId: 'post-processing/bokeh-dof' },
  ],
  terrain: [
    { label: '线性 Splat vs 高度混合', leftId: 'terrain/linear-splatmap', rightId: 'terrain/height-blend-terrain' },
    { label: '高度混合 vs 三平面悬崖', leftId: 'terrain/height-blend-terrain', rightId: 'terrain/triplanar-cliff-terrain' },
  ],
  foliage: [
    { label: 'Alpha 卡片 vs 几何草叶', leftId: 'foliage/alpha-card-grass', rightId: 'foliage/instanced-blade-grass' },
    { label: '草海 vs 可踩踏的草海', leftId: 'foliage/instanced-blade-grass', rightId: 'foliage/interactive-trampling-wind' },
  ],
  navigation: [
    { label: '网格 A* vs NavMesh 漏斗', leftId: 'navigation/grid-astar-jps', rightId: 'navigation/navmesh-funnel' },
    { label: '流场 vs ORCA 避障', leftId: 'navigation/flow-field-crowd', rightId: 'navigation/orca-rvo2-avoidance' },
  ],
  water: [
    { label: 'Fresnel 水面 vs 深度折射', leftId: 'water/mobile-fresnel-water', rightId: 'water/depth-refraction-caustics' },
    { label: '深度折射 vs Gerstner 海浪', leftId: 'water/depth-refraction-caustics', rightId: 'water/gerstner-planar-ocean' },
  ],
  'gi-reflections': [
    { label: '盒投影 CubeMap vs SSR', leftId: 'gi-reflections/box-projected-cubemap', rightId: 'gi-reflections/screen-space-reflections' },
    { label: '球谐探针 vs 半分辨率 SSGI', leftId: 'gi-reflections/spherical-harmonics-gi', rightId: 'gi-reflections/screen-space-gi' },
  ],
  'sky-clouds': [
    { label: '艺术渐变 vs 物理散射天空', leftId: 'sky-clouds/procedural-gradient-sky', rightId: 'sky-clouds/rayleigh-mie-sky' },
    { label: '单散射 vs Hillaire 2020 LUT', leftId: 'sky-clouds/rayleigh-mie-sky', rightId: 'sky-clouds/hillaire-atmosphere-lut' },
  ],
};
