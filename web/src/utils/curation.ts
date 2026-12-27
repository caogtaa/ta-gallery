/** One representative, visually legible demo per field — used for the cover plates. */
export const CATEGORY_COVER_TECH: Record<string, string> = {
  fog: 'fog/raymarched-volumetric-fog',
  showcases: 'showcases/color-ink',
  '3dgs': '3dgs/sdf-splat',
  foliage: 'foliage/instanced-blade-grass',
  'gi-reflections': 'gi-reflections/screen-space-reflections',
  navigation: 'navigation/flow-field-crowd',
  npr: 'npr/anime-character-npr',
  'post-processing': 'post-processing/dual-kawase-bloom',
  shadows: 'shadows/pcf-shadow',
  'sky-clouds': 'sky-clouds/billboard-parallax-clouds',
  terrain: 'terrain/triplanar-cliff-terrain',
  rain: 'rain/streak-splash',
  'vfx-decals': 'vfx-decals/screen-space-decals',
  water: 'water/gerstner-planar-ocean',
};

/** Compact English labels for the category index (full names live in the catalog). */
export const CATEGORY_SHORT_EN: Record<string, string> = {
  fog: 'FOG & ATMOSPHERE',
  showcases: 'CASE STUDIES',
  '3dgs': '3D GAUSSIAN SPLATTING',
  foliage: 'FOLIAGE & GRASS',
  'gi-reflections': 'REFLECTIONS & GI',
  navigation: 'NAVIGATION & AVOIDANCE',
  npr: 'NON-PHOTOREALISTIC RENDERING',
  'post-processing': 'POST-PROCESSING & HDR',
  shadows: 'SHADOW RENDERING',
  'sky-clouds': 'SKY & VOLUMETRIC CLOUDS',
  terrain: 'TERRAIN & LANDSCAPE LOD',
  rain: 'RAIN EFFECTS',
  'vfx-decals': 'VFX, PARTICLES & DECALS',
  water: 'WATER & FLUIDS',
};

/** Short, plain-language descriptions for the top-level index. */
export const CATEGORY_BLURB: Record<string, string> = {
  fog: '从一层薄雾，到能看见光柱的体积雾。',
  showcases: '穿过一座彩墨园林，拆看造型、设色和水面倒影。',
  '3dgs': '从距离场烘焙高斯点，观察椭圆投影如何拼出像素场景。',
  foliage: '草怎么长、树怎么透光，以及别再乱用 discard。',
  'gi-reflections': '反射都是假的，只是有些假得看不出来。',
  navigation: '一百个人同时挤过一扇门，还不互相撞上。',
  npr: '描边、色阶、网点，把三维画面画成二维。',
  'post-processing': '辉光、景深、抗锯齿，画面交付前的最后一公里。',
  shadows: '从脚下一团假影子，到能动的虚拟阴影贴图。',
  'sky-clouds': '一层渐变天空，或一整套会散射的大气。',
  terrain: '把两张贴图之间的接缝，藏进石头缝里。',
  rain: '在同一座石庭里观察雨丝落地、积水反光与像素雨雾。',
  'vfx-decals': '软粒子、爆炸序列帧与运动向量插帧、热浪折射，以及贴合台阶的延迟贴花。',
  water: '算出来的反光，和真正起伏的几何海浪。',
};

export const CATEGORY_BLURB_EN: Record<string, string> = {
  fog: 'From a thin haze to volumetric fog with visible light shafts.',
  showcases: 'Explore the geometry, pigments and reflections of an ink garden.',
  '3dgs': 'Bake Gaussian splats from distance fields and project them into pixel art.',
  foliage: 'How grass grows, how trees let light through, and why to stop over-using discard.',
  'gi-reflections': 'Reflections are all fake. Some are just harder to catch.',
  navigation: 'A hundred agents squeezing through one door without bumping into each other.',
  npr: 'Outlines, toon bands, halftone dots: painting a 3D frame to look 2D.',
  'post-processing': 'Bloom, depth of field, anti-aliasing: the last mile before the frame ships.',
  shadows: 'From a fake blob under the feet to movable virtual shadow maps.',
  'sky-clouds': 'A gradient sky, or a whole atmosphere that actually scatters.',
  terrain: 'Hiding the seam between two textures inside a rock crevice.',
  rain: 'Compare falling streaks, rippling reflections and pixel rain in one courtyard.',
  'vfx-decals': 'Soft smoke, explosion flipbooks with and without motion vectors, heat refraction, and decals on stairs.',
  water: 'Computed reflections, and geometry that genuinely rolls.',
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
  kicker_en?: string;
  title_en?: string;
  note_en?: string;
  leftLabel_en?: string;
  rightLabel_en?: string;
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
    kicker_en: 'Shadows / hardness',
    title_en: 'Planar vs PCF',
    note_en:
      'One projects a shadow onto a plane; the other samples a shadow map several times. The difference is the edge — and how many taps it costs every frame.',
    leftLabel_en: 'Planar',
    rightLabel_en: 'PCF',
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
    kicker_en: 'NPR / outlines',
    title_en: 'Inverted hull vs screen space',
    note_en:
      'Redraw the model along its normals: cheap, but it tears on hard edges. Detect depth and normal discontinuities in screen space: robust, but costs extra render targets.',
    leftLabel_en: 'Inverted hull',
    rightLabel_en: 'Screen space',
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
    kicker_en: 'Water / fake vs real',
    title_en: 'Fresnel vs Gerstner',
    note_en:
      'One is a reflection faked for mobile; the other is geometry that actually rises and bends its own normals.',
    leftLabel_en: 'Fresnel',
    rightLabel_en: 'Gerstner',
  },
];

export interface QuickCompare {
  label: string;
  label_en?: string;
  leftId: string;
  rightId: string;
}

export const CATEGORY_QUICK_COMPARES: Record<string, QuickCompare[]> = {
  '3dgs': [
    { label: '3DGS 动态重光照与软阴影 vs WebGPU 像素泵房烘焙', label_en: 'Relightable 3DGS & soft shadows vs WebGPU SDF splat bake', leftId: '3dgs/relight-soft-shadows', rightId: '3dgs/sdf-splat' },
  ],
  shadows: [
    { label: '硬边 Planar vs 软边 PCF', label_en: 'Hard Planar vs soft PCF', leftId: 'shadows/planar-shadow', rightId: 'shadows/pcf-shadow' },
    { label: 'PCF vs 接触硬化 PCSS', label_en: 'PCF vs contact-hardening PCSS', leftId: 'shadows/pcf-shadow', rightId: 'shadows/pcss-shadow' },
  ],
  fog: [
    { label: 'Froxel 空间分层 vs 时域重投影', label_en: 'Spatial vs temporal froxels', leftId: 'fog/froxel-volumetric-fog', rightId: 'fog/temporal-froxel' },
    { label: '交互地雾 vs 解析高度雾', label_en: 'Interactive ground fog vs height fog', leftId: 'fog/interactive-ground-fog', rightId: 'fog/analytical-height-fog' },
    { label: '距离雾 vs 高度雾', label_en: 'Distance fog vs height fog', leftId: 'fog/distance-exp-fog', rightId: 'fog/analytical-height-fog' },
    { label: '光线步进 vs Froxel 体积雾', label_en: 'Raymarch vs froxel volumetrics', leftId: 'fog/raymarched-volumetric-fog', rightId: 'fog/froxel-volumetric-fog' },
  ],
  npr: [
    { label: '薄壳透光蚕茧微纤维 vs 尼龙各向异性织物', label_en: 'Thin-shell silk cocoon vs nylon weave', leftId: 'npr/silk-thin-shell-translucency', rightId: 'npr/nylon-weave' },
    { label: '写实 5S 次表面皮肤与发丝 vs 卡通 Toon SSS 皮肤', label_en: 'Realistic 5S skin & hair vs stylized toon SSS', leftId: 'npr/realistic-sssss-skin-hair', rightId: 'npr/toon-sss' },
    { label: '流麻微闪片全息卡 vs MatCap 风格化材质', label_en: 'Parallax glitter quicksand card vs stylized MatCap', leftId: 'npr/glitter-quicksand-card', rightId: 'npr/matcap-stylized' },
    { label: '三色 Risograph 孔版 vs 钴蓝铜版雕刻', label_en: 'Three-ink Risograph vs cobalt copperplate', leftId: 'npr/risograph-print', rightId: 'npr/copperplate-engraving' },
    { label: '三色孔版印刷 vs 基础排线网点', label_en: 'Risograph print vs cross-hatching halftone', leftId: 'npr/risograph-print', rightId: 'npr/hatching-halftone' },
    { label: '双层散射 vs 原始控影', label_en: 'Dual-band scattering vs face shadows', leftId: 'npr/toon-sss', rightId: 'npr/face-shadow-lab' },
    { label: '面部投影 vs 深度边缘光', label_en: 'Face shadows vs depth rim', leftId: 'npr/face-shadow-lab', rightId: 'npr/anime-character-npr' },
    { label: '法线外扩 vs 屏幕空间描边', label_en: 'Inverted hull vs screen-space outline', leftId: 'npr/inverted-hull-outline', rightId: 'npr/screen-space-outline' },
    { label: '赛璐璐角色 vs 油画滤镜', label_en: 'Cel character vs painterly filter', leftId: 'npr/anime-character-npr', rightId: 'npr/kuwahara-painterly' },
  ],
  'post-processing': [
    { label: 'FDoG / XDoG 切线流墨线 vs Sobel 边缘检测', label_en: 'FDoG / XDoG flow edges vs Sobel edge detection', leftId: 'post-processing/xdog-flow-edges', rightId: 'post-processing/edge-detection' },
    { label: '边缘感知 ASCII / Bayer 抖动 vs 几何像素化', label_en: 'ASCII & Bayer dither vs geometric pixelize', leftId: 'post-processing/ascii-and-bayer-dither', rightId: 'post-processing/pixelize' },
    { label: '色彩映射 vs 双重 Kawase 辉光', label_en: 'Tonemapping vs dual Kawase bloom', leftId: 'post-processing/tonemapping-lut', rightId: 'post-processing/dual-kawase-bloom' },
    { label: 'SSAO/GTAO vs 图像模糊与景深', label_en: 'SSAO/GTAO vs image blur & DoF', leftId: 'post-processing/ssao-gtao', rightId: 'post-processing/image-blur' },
    { label: '故障艺术 vs 边缘检测霓虹', label_en: 'Glitch art vs neon edge detection', leftId: 'post-processing/glitch-art', rightId: 'post-processing/edge-detection' },
  ],
  terrain: [
    { label: '线性 Splat vs 高度混合', label_en: 'Linear splat vs height blend', leftId: 'terrain/linear-splatmap', rightId: 'terrain/height-blend-terrain' },
    { label: '高度混合 vs 三平面悬崖', label_en: 'Height blend vs triplanar cliffs', leftId: 'terrain/height-blend-terrain', rightId: 'terrain/triplanar-cliff-terrain' },
  ],
  foliage: [
    { label: '引导发丝柔丝毛发 vs 发光交互长绒', label_en: 'Groom fur (OIT) vs luminous fur', leftId: 'foliage/groom-fur', rightId: 'foliage/luminous-fur' },
    { label: '引导发丝柔丝毛发 vs 壳层绒苔', label_en: 'Groom fur vs shell moss', leftId: 'foliage/groom-fur', rightId: 'foliage/shell-moss' },
    { label: '滑动窗口 vs 固定压痕', label_en: 'Sliding vs fixed trails', leftId: 'foliage/sliding-trails', rightId: 'foliage/interactive-trampling-wind' },
    { label: '像素草 · 原版 vs 6.3 Astra Remake', label_en: 'Pixel grass · Original vs 6.3 Astra Remake', leftId: 'foliage/pixel-art-grass', rightId: 'foliage/pixel-art-grass-astra' },
    { label: '白桦遮罩树冠 vs 实体叶片', label_en: 'Masked birch vs solid leaves', leftId: 'foliage/masked-leaf-tree', rightId: 'foliage/solid-leaf-tree' },
    { label: '绒绒草 vs 吉卜力模型草', label_en: 'Round tufts vs modeled blades', leftId: 'foliage/round-tuft-grass', rightId: 'foliage/ghibli-grass' },
    { label: '吉卜力风格草坡 vs 几何草海', label_en: 'Painted hillside vs lit blades', leftId: 'foliage/ghibli-grass', rightId: 'foliage/instanced-blade-grass' },
    { label: '树冠 · 裁剪卡片 vs 实体叶片', label_en: 'Canopy · Cutout cards vs solid leaves', leftId: 'foliage/stylized-tree-foliage', rightId: 'foliage/solid-leaf-tree' },
    { label: '实例化草叶 vs WebGPU 聚簇草海', label_en: 'Instanced blades vs WebGPU clumps', leftId: 'foliage/instanced-blade-grass', rightId: 'foliage/procedural-grass' },
    { label: 'Alpha 卡片 vs 几何草叶', label_en: 'Alpha cards vs geometry blades', leftId: 'foliage/alpha-card-grass', rightId: 'foliage/instanced-blade-grass' },
    { label: '草海 vs 可踩踏的草海', label_en: 'Grass field vs trampleable grass', leftId: 'foliage/instanced-blade-grass', rightId: 'foliage/interactive-trampling-wind' },
    { label: '几何草海 vs t3ssel8r 像素草', label_en: 'Geometry blades vs t3ssel8r pixel grass', leftId: 'foliage/instanced-blade-grass', rightId: 'foliage/pixel-art-grass' },
  ],
  navigation: [
    { label: '网格 A* vs NavMesh 漏斗', label_en: 'Grid A* vs NavMesh funnel', leftId: 'navigation/grid-astar-jps', rightId: 'navigation/navmesh-funnel' },
    { label: '流场 vs ORCA 避障', label_en: 'Flow field vs ORCA avoidance', leftId: 'navigation/flow-field-crowd', rightId: 'navigation/orca-rvo2-avoidance' },
  ],
  water: [
    { label: '蓝眼泪夜海荧光尾流 vs 引导气泡湿泡沫', label_en: 'Bioluminescent wake vs guided wet foam', leftId: 'water/bioluminescent-wake', rightId: 'water/wet-foam' },
    { label: '引导气泡湿泡沫 vs 欧拉 NS 漩涡', label_en: 'Guided wet foam vs Eulerian NS', leftId: 'water/wet-foam', rightId: 'water/eulerian-navier-stokes' },
    { label: '引导气泡湿泡沫 vs 浅水礁滩', label_en: 'Guided wet foam vs tidal shallows', leftId: 'water/wet-foam', rightId: 'water/tidal-shallows' },
    { label: '河道输运 vs 礁滩推水', label_en: 'River vs tidal shallows', leftId: 'water/river-transport', rightId: 'water/tidal-shallows' },
    { label: '礁滩浅水方程 vs 涟漪波动方程', label_en: 'Tidal shallows vs wave ripples', leftId: 'water/tidal-shallows', rightId: 'water/shallow-water-ripples' },
    { label: '频谱海浪 vs 六波投影海面', label_en: 'FFT vs six-wave projected ocean', leftId: 'water/cascaded-fft-ocean', rightId: 'water/projected-grid-ocean' },
    { label: 'Gerstner vs 三级联 FFT', label_en: 'Gerstner vs cascaded FFT', leftId: 'water/gerstner-planar-ocean', rightId: 'water/cascaded-fft-ocean' },
    { label: '风之杖卡通水 vs 深度折射', label_en: 'Wind Waker toon vs depth refraction', leftId: 'water/wind-waker-toon-water', rightId: 'water/depth-refraction-caustics' },
    { label: 'Fresnel 水面 vs 深度折射', label_en: 'Fresnel water vs depth refraction', leftId: 'water/mobile-fresnel-water', rightId: 'water/depth-refraction-caustics' },
    { label: '深度折射 vs Gerstner 海浪', label_en: 'Depth refraction vs Gerstner ocean', leftId: 'water/depth-refraction-caustics', rightId: 'water/gerstner-planar-ocean' },
    { label: '无限投影海面 vs 水下过渡', label_en: 'Projected ocean vs underwater split', leftId: 'water/projected-grid-ocean', rightId: 'water/underwater-transition' },
  ],
  'gi-reflections': [
    { label: '多层视差冰晶与夹丝磨砂玻璃 vs 零贴图薄膜干涉铬', label_en: 'Parallax ice & frosted glass vs thin-film chrome', leftId: 'gi-reflections/parallax-ice-and-frosted-glass', rightId: 'gi-reflections/thin-film-chrome' },
    { label: '零贴图薄膜干涉铬 vs Split-Sum PBR IBL', label_en: 'Thin-film procedural studio vs split-sum IBL', leftId: 'gi-reflections/thin-film-chrome', rightId: 'gi-reflections/specular-ibl-splitsum' },
    { label: '双光照贴图 vs 多时段 SH', label_en: 'Dual lightmaps vs SH cycle', leftId: 'gi-reflections/lightmap-cycle', rightId: 'gi-reflections/probe-cycle' },
    { label: '盒投影 CubeMap vs SSR', label_en: 'Box-projected cubemap vs SSR', leftId: 'gi-reflections/box-projected-cubemap', rightId: 'gi-reflections/screen-space-reflections' },
    { label: '球谐探针 vs 半分辨率 SSGI', label_en: 'SH probes vs half-res SSGI', leftId: 'gi-reflections/spherical-harmonics-gi', rightId: 'gi-reflections/screen-space-gi' },
  ],
  'sky-clouds': [
    { label: '局部 SDF 筋斗云 vs 全局 3D 体积云海', label_en: 'Localized SDF nimbus vs global volumetric clouds', leftId: 'sky-clouds/sdf-localized-cloud', rightId: 'sky-clouds/volumetric-raymarched-clouds' },
    { label: '艺术渐变 vs 物理散射天空', label_en: 'Artistic gradient vs scattering sky', leftId: 'sky-clouds/procedural-gradient-sky', rightId: 'sky-clouds/rayleigh-mie-sky' },
    { label: '单散射 vs Hillaire 2020 LUT', label_en: 'Single scattering vs Hillaire 2020 LUT', leftId: 'sky-clouds/rayleigh-mie-sky', rightId: 'sky-clouds/hillaire-atmosphere-lut' },
  ],
  rain: [
    { label: '玻璃雨滴折射雾窗 vs 屏幕空间像素雨', label_en: 'Rain on glass refraction vs pixel rain', leftId: 'rain/rain-on-glass', rightId: 'rain/pixel-rain' },
    { label: '玻璃雨滴折射雾窗 vs 角色水膜双平面投影', label_en: 'Rain on glass vs character rest-pose rain', leftId: 'rain/rain-on-glass', rightId: 'rain/character-rain' },
    { label: '角色水膜 vs 空中雨丝', label_en: 'Wet character vs streaks', leftId: 'rain/character-rain', rightId: 'rain/streak-splash' },
    { label: 'GPU 实例化雨丝 vs 屏幕空间像素雨', label_en: 'GPU instancing vs screen-space rain', leftId: 'rain/streak-splash', rightId: 'rain/pixel-rain' },
    { label: 'GPU 实例化飞溅 vs 法线扰动涟漪', label_en: 'Instanced splashes vs ripple normals', leftId: 'rain/streak-splash', rightId: 'rain/wet-pavement' },
  ],
  'vfx-decals': [
    { label: '3D Smooth-Min 柔体果冻史莱姆 vs 热浪折射扭曲', label_en: '3D Smooth-Min metaball slime vs screen-space refraction', leftId: 'vfx-decals/metaball-slime-jelly', rightId: 'vfx-decals/heat-refraction-distortion' },
    { label: 'GPU+VAT 万级动画合批 vs Compute 方块重组', label_en: 'GPU+VAT 10K instanced crowd vs compute blocks', leftId: 'vfx-decals/vat-instanced-animation', rightId: 'vfx-decals/compute-blocks' },
    { label: 'JFA+1 精确 2D 欧氏 SDF 水波 vs Mip 模糊近似 SDF 波纹', label_en: 'Exact JFA+1 Euclidean SDF vs Mip-blur approx SDF', leftId: 'vfx-decals/jfa-exact-2d-sdf', rightId: 'vfx-decals/silhouette-contour-ripples' },
    { label: 'GPU UV 空间实时网格彩绘 vs 屏幕空间延迟贴花', label_en: 'UV-space mesh painting vs screen-space decals', leftId: 'vfx-decals/realtime-uv-mesh-painting', rightId: 'vfx-decals/screen-space-decals' },
    { label: '史瓦西黑洞引力透镜 vs 屏幕空间热浪折射', label_en: 'Schwarzschild black hole lensing vs screen-space refraction', leftId: 'vfx-decals/black-hole-lensing', rightId: 'vfx-decals/heat-refraction-distortion' },
    { label: 'WebGPU 体素化粒子自阴影 vs 百万粒子深度碰撞', label_en: 'WebGPU voxelized particle shadows vs 1M depth particles', leftId: 'vfx-decals/voxelized-particles', rightId: 'vfx-decals/gpu-compute-particles' },
    { label: '剪影 Mip 等高线扩散波 vs 噪声燃烧溶解', label_en: 'Mip silhouette contour ripples vs burn-edge dissolve', leftId: 'vfx-decals/silhouette-contour-ripples', rightId: 'vfx-decals/dissolve-burn-edge' },
    { label: 'WebGPU 3D 力场火焰 vs 2D 流体火把', label_en: 'WebGPU 3D force-field fire vs 2D fluid fire', leftId: 'vfx-decals/force-field-fire', rightId: 'vfx-decals/fluid-fire' },
    { label: 'WebGPU 3D 力场火焰 vs 3D 像素篝火', label_en: 'WebGPU 3D force-field fire vs 3D pixel campfire', leftId: 'vfx-decals/force-field-fire', rightId: 'vfx-decals/pixel-campfire' },
    { label: '3D 体积像素篝火 vs 2D 流体火把', label_en: '3D pixel campfire vs 2D fluid fire', leftId: 'vfx-decals/pixel-campfire', rightId: 'vfx-decals/fluid-fire' },
    { label: '网格粒子化 vs 材质溶解', label_en: 'Surface emission vs dissolve', leftId: 'vfx-decals/mesh-embers', rightId: 'vfx-decals/dissolve-burn-edge' },
    { label: '纯 Flipbook vs 运动向量插帧', label_en: 'Flipbook vs Flipbook + Motion Vectors', leftId: 'vfx-decals/flipbook', rightId: 'vfx-decals/flipbook-motion-vector' },
    { label: '噪声燃烧溶解 vs 热浪冲击波', label_en: 'Burn-edge dissolve vs heat shockwave', leftId: 'vfx-decals/dissolve-burn-edge', rightId: 'vfx-decals/heat-refraction-distortion' },
    { label: '热浪折射 vs 屏幕空间延迟贴花', label_en: 'Heat distortion vs screen-space decals', leftId: 'vfx-decals/heat-refraction-distortion', rightId: 'vfx-decals/screen-space-decals' },
  ],
};

export function localizedCompare(compare: CuratedCompare, lang: 'zh' | 'en'): CuratedCompare {
  if (lang !== 'en') return compare;
  return {
    ...compare,
    kicker: compare.kicker_en ?? compare.kicker,
    title: compare.title_en ?? compare.title,
    note: compare.note_en ?? compare.note,
    leftLabel: compare.leftLabel_en ?? compare.leftLabel,
    rightLabel: compare.rightLabel_en ?? compare.rightLabel,
  };
}

export function localizedQuickCompareLabel(compare: QuickCompare, lang: 'zh' | 'en'): string {
  return lang === 'en' ? compare.label_en ?? compare.label : compare.label;
}
