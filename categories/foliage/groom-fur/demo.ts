import * as THREE from 'three';
import { computeLightDirection, createRawGLSL3Material } from '@shared/harness/shader-utils';
import { surfacePointer } from '@shared/harness/surface-pointer';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import {
  type CharacterKind,
  FOX_PALETTES,
  MONSTER_PALETTES,
  type PaletteSpec,
  buildBasePlushGeometry,
  buildChildStrandsGeometry,
  buildGuideRoots,
  characterHeadSDF,
  characterSDFGradient,
} from './sdf-character';
import { type GroomPhysicsState, type PetInteraction, createGroomPhysics } from './physics';
import { createGroomStage } from './stage';

import furVert from './core/fur-ribbon.vert.glsl?raw';
import furFrag from './core/fur-ribbon.frag.glsl?raw';
import baseVert from './core/base-plush.vert.glsl?raw';
import baseFrag from './core/base-plush.frag.glsl?raw';
import eyesVert from './core/eyes.vert.glsl?raw';
import eyesFrag from './core/eyes.frag.glsl?raw';
import postVert from './core/post.vert.glsl?raw';
import postFrag from './core/post.frag.glsl?raw';

const HALTON_8: Array<[number, number]> = [
  [0.5, 0.333333],
  [0.25, 0.666667],
  [0.75, 0.111111],
  [0.125, 0.444444],
  [0.625, 0.777778],
  [0.375, 0.222222],
  [0.875, 0.555556],
  [0.0625, 0.888889],
];

const controls: TechniqueControlDef[] = [
  {
    key: 'character',
    label: '角色造型 / Character',
    type: 'select',
    defaultValue: 'fox',
    options: [
      { value: 'fox', label: '绒狐 · 柔丝 / Plush Fox' },
      { value: 'monster', label: '毛怪 · 怪角斑纹 / Pixar Monster' },
    ],
  },
  {
    key: 'palette',
    label: '毛色方案 / Palette',
    type: 'select',
    defaultValue: '0',
    options: [
      { value: '0', label: '幻紫绒狐 / 苏利文蓝 (Default)' },
      { value: '1', label: '暖橘小狐 / 甜莓怪兽' },
      { value: '2', label: '玫粉樱狐 / 薄荷丛林' },
      { value: '3', label: '冰蓝星狐 / 幻紫毛怪' },
    ],
  },
  {
    key: 'environment',
    label: '背景场景 / Environment',
    type: 'select',
    defaultValue: 'sanctuary',
    options: [
      { value: 'sanctuary', label: '星月浮庭 / Moon Sanctuary' },
      { value: 'studio', label: '纯暗影棚 / Dark Studio' },
    ],
  },
  {
    key: 'renderMode',
    label: '抗锯齿管线 / AA Scheme',
    type: 'select',
    defaultValue: 'oit-taa',
    options: [
      { value: 'oit-taa', label: '2-MRT 对数 OIT + TAA (零锯齿)' },
      { value: 'oit', label: '单帧对数 OIT (无 TAA)' },
      { value: 'dither', label: '4× A2C 抖动裁剪对比 (噪点对照)' },
    ],
  },
  {
    key: 'view',
    label: '诊断视图 / Diagnostic View',
    type: 'select',
    defaultValue: 'full',
    options: [
      { value: 'full', label: '完整成片 (STEP 05) / Final' },
      { value: 'guides', label: '引导发丝 2560 (STEP 01) / Guides' },
      { value: 'albedo', label: '根梢固有色 (STEP 02) / Albedo' },
      { value: 'ao', label: '根梢与簇 AO (STEP 03) / Clump AO' },
      { value: 'mask', label: '分区色彩 Mask / Region Mask' },
      { value: 'tangent', label: '发丝切线流向 / Tangent Flow' },
    ],
  },
  {
    key: 'interactMode',
    label: '左键交互模式 / LMB Mode',
    type: 'select',
    defaultValue: 'pet',
    options: [
      { value: 'pet', label: '轻抚拨毛 (^ ^ 微笑) / Pet & Brush' },
      { value: 'wind', label: '划屏起风 (> < 吹拂) / Wind Swipe' },
    ],
  },
  {
    key: 'expression',
    label: '眼神表情 / Eye Expression',
    type: 'select',
    defaultValue: 'auto',
    options: [
      { value: 'auto', label: '自动互动 / Auto Reactive' },
      { value: '0', label: '经典眼神 / Classic' },
      { value: '1', label: '开心微笑 (^ ^) / Smile' },
      { value: '2', label: '慵懒眯眼 (— —) / Chill' },
      { value: '3', label: '迎风惊喜 (> <) / Wind' },
    ],
  },
  {
    key: 'renderScale',
    label: '渲染分辨率 / Render Scale',
    type: 'select',
    defaultValue: '1.0',
    options: [
      { value: '1.0', label: '1.0× 标准 (推荐流畅) / Standard' },
      { value: '1.25', label: '1.25× 超清 / Crisp' },
      { value: '1.5', label: '1.5× SSAA / Ultra' },
    ],
  },
  {
    key: 'density',
    label: '毛发根数 / Strand Count',
    type: 'select',
    defaultValue: 'auto',
    options: [
      { value: 'auto', label: '按画质档位自动 (Auto)' },
      { value: '65536', label: '65,536 根 (轻量)' },
      { value: '131072', label: '131,072 根 (标准)' },
      { value: '196608', label: '196,608 根 (浓密)' },
      { value: '262144', label: '262,144 根 (高密)' },
    ],
  },
  {
    key: 'furLength',
    label: '毛发长度 / Fur Length',
    type: 'number',
    min: 0.55,
    max: 1.55,
    step: 0.05,
    defaultValue: 1.0,
  },
  {
    key: 'clumpAmount',
    label: '成簇蓬松 / Clumping',
    type: 'number',
    min: 0.0,
    max: 1.0,
    step: 0.05,
    defaultValue: 0.44,
  },
  {
    key: 'rimStrength',
    label: '丝绒背光透射 / Velvet Rim',
    type: 'number',
    min: 0.0,
    max: 1.8,
    step: 0.05,
    defaultValue: 1.05,
  },
  {
    key: 'scatterStrength',
    label: '多重散射饱和 / Multi-Scatter',
    type: 'number',
    min: 0.0,
    max: 1.8,
    step: 0.05,
    defaultValue: 1.0,
  },
  {
    key: 'windStrength',
    label: '3D 行波风力 / Wind Strength',
    type: 'number',
    min: 0.0,
    max: 2.4,
    step: 0.05,
    defaultValue: 0.65,
  },
];

const VIEW_MAP: Record<string, number> = {
  full: 0,
  albedo: 1,
  ao: 2,
  mask: 3,
  tangent: 4,
  guides: 5,
};

const VIEW_HINTS: Record<number, { title: string; hint: string }> = {
  1: {
    title: 'STEP 02 · 根梢固有色 (Albedo)',
    hint: '关闭光照与高光，观察 3 通道分区色彩 Mask 与单根发丝从根部到毛尖的渐变过渡。',
  },
  2: {
    title: 'STEP 03 · 根梢与簇间 AO',
    hint: '暗部编码发根深度、簇心遮蔽与眼窝凹槽 AO，是绒毛告别扁平、显出厚实绒感的关键。',
  },
  3: {
    title: '分区色彩 Mask (R主色 / G奶油斑纹 / B内耳细节)',
    hint: '解析 SDF 实时生成的三通道分区权重，绒狐驱动白颊与粉耳，毛怪驱动 3D 紫色斑纹。',
  },
  4: {
    title: '发丝切线流向 (World Tangent)',
    hint: 'Catmull-Rom 样条解析求导得到的逐像素切线 T，直接驱动 Marschner R+TRT 双层各向异性高光。',
  },
  5: {
    title: 'STEP 01 · SDF 底模 + 2,560 引导丝',
    hint: '纯数学解析 SDF 底模与 2,560 根 5 节点 Verlet 物理骨架，驱动全部 13–26 万根子发丝实时交互。',
  },
};

function makeRT(
  w: number,
  h: number,
  opts: { depth?: boolean; count?: number; half?: boolean; nearest?: boolean; name: string },
) {
  const filter = opts.nearest ? THREE.NearestFilter : THREE.LinearFilter;
  const rt = new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), {
    depthBuffer: opts.depth ?? false,
    stencilBuffer: false,
    count: opts.count ?? 1,
    type: opts.half === false ? THREE.UnsignedByteType : THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: filter,
    magFilter: filter,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  if ((opts.count ?? 1) > 1) {
    rt.textures[0].name = opts.name + '_Accum';
    rt.textures[1].name = opts.name + '_Optical';
  } else {
    rt.texture.name = opts.name;
  }
  return rt;
}

/** Raymarch against the analytical character head SDF in local space */
function raycastCharacterSDF(
  kind: CharacterKind,
  ray: THREE.Ray,
  invModel: THREE.Matrix4,
  outPos: THREE.Vector3,
  outNorm: THREE.Vector3,
): boolean {
  const localRay = _tmpRay.copy(ray).applyMatrix4(invModel);
  const o = localRay.origin;
  const d = localRay.direction;

  // Quick bounding sphere test (radius 1.45)
  const b = o.dot(d);
  const c = o.dot(o) - 1.45 * 1.45;
  const disc = b * b - c;
  if (disc < 0) return false;
  const sqrtD = Math.sqrt(disc);
  let t = Math.max(0.05, -b - sqrtD);
  const tMax = -b + sqrtD;
  if (tMax < 0.05) return false;

  for (let i = 0; i < 32; i++) {
    const px = o.x + d.x * t;
    const py = o.y + d.y * t;
    const pz = o.z + d.z * t;
    const dist = characterHeadSDF(kind, px, py, pz) - 0.14; // hit outer plush envelope smoothly
    if (dist < 0.012) {
      outPos.set(px, py, pz);
      characterSDFGradient(kind, px, py, pz, false, outNorm);
      return true;
    }
    t += Math.max(0.025, dist * 0.85);
    if (t > tMax) break;
  }
  return false;
}

const _tmpRay = new THREE.Ray();
const _tmpInvMat = new THREE.Matrix4();
const _tmpPlane = new THREE.Plane();
const _tmpHit = new THREE.Vector3();
const _tmpNorm = new THREE.Vector3();
const _tmpPrevHit = new THREE.Vector3();
const _tmpHeadWorld = new THREE.Vector3();
const _tmpHeadView = new THREE.Vector3();
const _tmpLook = new THREE.Vector3();
const _tmpCamFwd = new THREE.Vector3();
const _tmpCamMatrix = new THREE.Matrix4();
const _tmpJitterCam = new THREE.PerspectiveCamera();

export function createGroomFurRuntime(): TechniqueRuntime {
  const params: Record<string, number | boolean | string> = {};
  for (const c of controls) params[c.key] = c.defaultValue;

  const lightDir = new THREE.Vector3(0.35, 0.72, 0.58).normalize();
  const stage = createGroomStage(2560);

  let activeKind: CharacterKind = 'fox';
  let activeGuideCount = 2560;
  let activeStrandCount = 131072;

  let baseGeo: THREE.BufferGeometry | null = null;
  let strandGeo: THREE.InstancedBufferGeometry | null = null;
  let physics: GroomPhysicsState | null = null;

  // Inner plush base mesh materials (color pass + soft depth prepass)
  const baseUniforms = {
    uLightDir: { value: lightDir.clone() },
    uViewMode: { value: 0 },
    uSolidMode: { value: 0 },
    uMainRoot: { value: new THREE.Vector3() },
    uMainMid: { value: new THREE.Vector3() },
    uAccentRoot: { value: new THREE.Vector3() },
    uAccentMid: { value: new THREE.Vector3() },
    uDetailRoot: { value: new THREE.Vector3() },
    uDetailMid: { value: new THREE.Vector3() },
  };

  const baseColorMat = createRawGLSL3Material({
    name: 'BasePlushCore',
    vertexShader: baseVert,
    fragmentShader: baseFrag,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    uniforms: baseUniforms,
  });

  const baseDepthMat = createRawGLSL3Material({
    name: 'SoftDepthPrepass',
    vertexShader: baseVert,
    fragmentShader: baseFrag,
    defines: { DEPTH_PASS: 1 },
    depthTest: true,
    depthWrite: true,
    uniforms: baseUniforms,
  });

  const baseColorMesh = new THREE.Mesh(new THREE.BufferGeometry(), baseColorMat);
  baseColorMesh.name = 'InnerPlushHead';
  baseColorMesh.renderOrder = 5;
  const baseDepthMesh = new THREE.Mesh(new THREE.BufferGeometry(), baseDepthMat);
  baseDepthMesh.name = 'InnerPlushDepth';
  stage.characterGroup.add(baseColorMesh);
  stage.depthCharGroup.add(baseDepthMesh);

  // Instanced Fur Ribbon materials (2-MRT OIT default + 4x A2C Dither comparison)
  const furUniforms = {
    uGuideTex: { value: null as THREE.DataTexture | null },
    uBaseDepthTex: { value: null as THREE.Texture | null },
    uViewportPx: { value: new THREE.Vector2(800, 600) },
    uLightDir: { value: lightDir.clone() },
    uHeadCenterZ: { value: 4.0 },
    uClumpAmount: { value: 0.52 },
    uWidthScale: { value: 1.0 },
    uDitherMode: { value: 0.0 },
    uRimStrength: { value: 1.05 },
    uScatterStrength: { value: 1.0 },
    uViewMode: { value: 0 },
    uFramePhase: { value: 0 },
    uMainRoot: { value: new THREE.Vector3() },
    uMainMid: { value: new THREE.Vector3() },
    uMainTip: { value: new THREE.Vector3() },
    uAccentRoot: { value: new THREE.Vector3() },
    uAccentMid: { value: new THREE.Vector3() },
    uAccentTip: { value: new THREE.Vector3() },
    uDetailRoot: { value: new THREE.Vector3() },
    uDetailMid: { value: new THREE.Vector3() },
    uDetailTip: { value: new THREE.Vector3() },
  };

  // Pure (ONE, ONE) additive blend across both MRT attachments for Logarithmic-Transmission WBOIT
  const furOitMat = createRawGLSL3Material({
    name: 'FurRibbons_OIT_MRT',
    vertexShader: furVert,
    fragmentShader: furFrag,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    blendEquationAlpha: THREE.AddEquation,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: THREE.OneFactor,
    uniforms: furUniforms,
  });

  const furDitherMat = createRawGLSL3Material({
    name: 'FurRibbons_A2C_Dither',
    vertexShader: furVert,
    fragmentShader: furFrag,
    defines: { DITHER_MODE: 1 },
    transparent: false,
    depthTest: true,
    depthWrite: true,
    side: THREE.DoubleSide,
    uniforms: furUniforms,
  });

  const furMesh = new THREE.Mesh(new THREE.BufferGeometry(), furOitMat);
  furMesh.name = 'GroomFurStrands';
  furMesh.frustumCulled = false;
  stage.furCharGroup.add(furMesh);

  // Analytical 2D SDF Eyes (left + right quads in eyeCharGroup)
  const eyeGeo = new THREE.PlaneGeometry(0.28, 0.30);
  const makeEye = (side: number) => {
    const mat = createRawGLSL3Material({
      name: side < 0 ? 'EyeSDF_L' : 'EyeSDF_R',
      vertexShader: eyesVert,
      fragmentShader: eyesFrag,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uBaseDepthTex: { value: null as THREE.Texture | null },
        uViewportPx: { value: new THREE.Vector2(800, 600) },
        uExpression: { value: 0 },
        uBlink: { value: 0 },
        uSide: { value: side },
        uMonsterEye: { value: 0 },
        uGlowTint: { value: new THREE.Vector3(0.76, 0.68, 1.0) },
      },
    });
    const mesh = new THREE.Mesh(eyeGeo, mat);
    mesh.name = side < 0 ? 'EyeL' : 'EyeR';
    stage.eyeCharGroup.add(mesh);
    return { mesh, mat };
  };
  const eyeL = makeEye(-1);
  const eyeR = makeEye(1);

  function positionEyes(kind: CharacterKind) {
    if (kind === 'fox') {
      eyeL.mesh.position.set(-0.31, -0.02, 0.83);
      eyeL.mesh.rotation.set(0, -0.25, 0);
      eyeL.mesh.scale.set(1.0, 1.08, 1.0);
      eyeR.mesh.position.set(0.31, -0.02, 0.83);
      eyeR.mesh.rotation.set(0, 0.25, 0);
      eyeR.mesh.scale.set(1.0, 1.08, 1.0);
    } else {
      eyeL.mesh.position.set(-0.29, 0.14, 0.88);
      eyeL.mesh.rotation.set(0, -0.20, 0);
      eyeL.mesh.scale.set(1.02, 0.98, 1.0);
      eyeR.mesh.position.set(0.29, 0.14, 0.88);
      eyeR.mesh.rotation.set(0, 0.20, 0);
      eyeR.mesh.scale.set(1.02, 0.98, 1.0);
    }
  }

  // Post-processing fullscreen quad & passes
  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const postUniforms = {
    uOpaqueTex: { value: null as THREE.Texture | null },
    uAccumTex: { value: null as THREE.Texture | null },
    uOpticalTex: { value: null as THREE.Texture | null },
    uHistoryTex: { value: null as THREE.Texture | null },
    uBloomTex: { value: null as THREE.Texture | null },
    uTexelSize: { value: new THREE.Vector2(1 / 800, 1 / 600) },
    uBlurDir: { value: new THREE.Vector2(1 / 400, 0) },
    uHistoryWeight: { value: 0.82 },
    uBloomStrength: { value: 0.34 },
    uExposure: { value: 1.06 },
  };

  const makePostPass = (define: string, name: string) => {
    const mat = createRawGLSL3Material({
      name,
      vertexShader: postVert,
      fragmentShader: postFrag,
      defines: { [define]: 1 },
      depthTest: false,
      depthWrite: false,
      uniforms: postUniforms,
    });
    const sc = new THREE.Scene();
    const m = new THREE.Mesh(quadGeo, mat);
    m.name = name + '_Quad';
    m.frustumCulled = false;
    sc.add(m);
    return { scene: sc, mat };
  };

  const resolvePass = makePostPass('RESOLVE', 'OIT_Resolve');
  const taaPass = makePostPass('TAA', 'TAA_YCoCg');
  const bloomPrePass = makePostPass('BLOOM_PRE', 'Bloom_Prefilter');
  const bloomBlurPass = makePostPass('BLOOM_BLUR', 'Bloom_Blur');
  const tonemapPass = makePostPass('TONEMAP', 'ACES_Tonemap');

  // Offscreen render targets (dynamically sized to physical viewport pixels)
  let opaqueRT: THREE.WebGLRenderTarget | null = null;
  let baseDepthRT: THREE.WebGLRenderTarget | null = null;
  let oitRT: THREE.WebGLRenderTarget | null = null;
  let resolvedRT: THREE.WebGLRenderTarget | null = null;
  let taaA: THREE.WebGLRenderTarget | null = null;
  let taaB: THREE.WebGLRenderTarget | null = null;
  let bloomA: THREE.WebGLRenderTarget | null = null;
  let bloomB: THREE.WebGLRenderTarget | null = null;
  let rtW = 0;
  let rtH = 0;
  let taaValid = false;

  function disposeTargets() {
    for (const rt of [opaqueRT, baseDepthRT, oitRT, resolvedRT, taaA, taaB, bloomA, bloomB]) {
      rt?.dispose();
    }
    opaqueRT = baseDepthRT = oitRT = resolvedRT = taaA = taaB = bloomA = bloomB = null;
    rtW = 0;
    rtH = 0;
    taaValid = false;
  }

  function ensureTargets(w: number, h: number) {
    if (opaqueRT && rtW === w && rtH === h) return;
    disposeTargets();
    opaqueRT = makeRT(w, h, { depth: true, name: 'OpaqueScene' });
    baseDepthRT = makeRT(w, h, { depth: true, nearest: true, name: 'SoftBaseDepth' });
    oitRT = makeRT(w, h, { depth: false, count: 2, name: 'LogOIT_MRT' });
    resolvedRT = makeRT(w, h, { depth: false, name: 'ResolvedHDR' });
    taaA = makeRT(w, h, { depth: false, name: 'TAA_HistoryA' });
    taaB = makeRT(w, h, { depth: false, name: 'TAA_HistoryB' });
    // Quarter-res bloom pair cuts blur fillrate 4x while giving a wider, softer lantern/eye halo
    const bw = Math.max(2, Math.floor(w / 4));
    const bh = Math.max(2, Math.floor(h / 4));
    bloomA = makeRT(bw, bh, { depth: false, name: 'BloomQuarterA' });
    bloomB = makeRT(bw, bh, { depth: false, name: 'BloomQuarterB' });
    rtW = w;
    rtH = h;
    taaValid = false;
  }

  function rebuildCharacter(kind: CharacterKind, guideCount: number, strandCount: number) {
    baseGeo?.dispose();
    strandGeo?.dispose();
    physics?.dispose();

    const guides = buildGuideRoots(kind, guideCount);
    baseGeo = buildBasePlushGeometry(kind, 0.022);
    strandGeo = buildChildStrandsGeometry(kind, guides, strandCount, 4);
    physics = createGroomPhysics(kind, guides);

    baseColorMesh.geometry = baseGeo;
    baseDepthMesh.geometry = baseGeo;
    furMesh.geometry = strandGeo;
    furUniforms.uGuideTex.value = physics.guideTexture;

    stage.rebuildGuideLines(guideCount);
    positionEyes(kind);

    activeKind = kind;
    activeGuideCount = guideCount;
    activeStrandCount = strandCount;
    taaValid = false;
  }

  function getActivePalette(): PaletteSpec {
    const list = activeKind === 'fox' ? FOX_PALETTES : MONSTER_PALETTES;
    const idx = Math.max(0, Math.min(list.length - 1, parseInt(String(params.palette), 10) || 0));
    return list[idx];
  }

  function applyPaletteUniforms(pal: PaletteSpec) {
    baseUniforms.uMainRoot.value.set(...pal.mainRoot);
    baseUniforms.uMainMid.value.set(...pal.mainMid);
    baseUniforms.uAccentRoot.value.set(...pal.accentRoot);
    baseUniforms.uAccentMid.value.set(...pal.accentMid);
    baseUniforms.uDetailRoot.value.set(...pal.detailRoot);
    baseUniforms.uDetailMid.value.set(...pal.detailMid);

    furUniforms.uMainRoot.value.set(...pal.mainRoot);
    furUniforms.uMainMid.value.set(...pal.mainMid);
    furUniforms.uMainTip.value.set(...pal.mainTip);
    furUniforms.uAccentRoot.value.set(...pal.accentRoot);
    furUniforms.uAccentMid.value.set(...pal.accentMid);
    furUniforms.uAccentTip.value.set(...pal.accentTip);
    furUniforms.uDetailRoot.value.set(...pal.detailRoot);
    furUniforms.uDetailMid.value.set(...pal.detailMid);
    furUniforms.uDetailTip.value.set(...pal.detailTip);

    eyeL.mat.uniforms.uGlowTint.value.set(...pal.mainTip);
    eyeR.mat.uniforms.uGlowTint.value.set(...pal.mainTip);
  }

  // Interactive LMB petting & wind swipe via TA Gallery's shared surfacePointer (Agent.md compliant!)
  const interaction: PetInteraction = {
    active: false,
    mode: 'pet',
    localPos: new THREE.Vector3(),
    localVel: new THREE.Vector3(),
    localNormal: new THREE.Vector3(0, 0, 1),
    gustTimer: 0,
    gustDir: new THREE.Vector3(1, 0.2, 0),
  };
  let pointerEngaged = false;
  let reactionHold = 0; // holds happy eye reaction briefly after release
  let reactionExpr = 0;

  const pointer = surfacePointer(
    () => true,
    (raycaster, first, _ndc, cam) => {
      const mode = params.interactMode === 'wind' ? 'wind' : 'pet';
      interaction.mode = mode;
      stage.characterGroup.updateMatrixWorld(true);
      _tmpInvMat.copy(stage.characterGroup.matrixWorld).invert();

      if (mode === 'pet') {
        const hit = raycastCharacterSDF(activeKind, raycaster.ray, _tmpInvMat, _tmpHit, _tmpNorm);
        if (!hit) {
          pointerEngaged = false;
          return false;
        }
        if (first) {
          interaction.localVel.set(0, 0, 0);
        } else {
          interaction.localVel.subVectors(_tmpHit, _tmpPrevHit).multiplyScalar(32.0);
          const vLen = interaction.localVel.length();
          if (vLen > 12.0) interaction.localVel.multiplyScalar(12.0 / vLen);
        }
        _tmpPrevHit.copy(_tmpHit);
        interaction.localPos.copy(_tmpHit);
        interaction.localNormal.copy(_tmpNorm);
        pointerEngaged = true;
        reactionExpr = 1; // ^ ^ happy smile eyes while petting
        reactionHold = 0.75;
        return true;
      }

      // Wind swipe mode: intersect view-facing plane through head center
      cam.getWorldDirection(_tmpCamFwd);
      _tmpHeadWorld.copy(stage.characterGroup.position);
      _tmpPlane.setFromNormalAndCoplanarPoint(_tmpCamFwd, _tmpHeadWorld);
      if (!raycaster.ray.intersectPlane(_tmpPlane, _tmpHit)) {
        pointerEngaged = false;
        return false;
      }
      // Restrict swipe envelope so far-away clicks don't inject phantom blasts
      if (_tmpHit.distanceTo(_tmpHeadWorld) > 2.6) {
        pointerEngaged = false;
        return false;
      }
      _tmpHit.applyMatrix4(_tmpInvMat);
      if (first) {
        interaction.localVel.set(0, 0, 0);
      } else {
        interaction.localVel.subVectors(_tmpHit, _tmpPrevHit).multiplyScalar(36.0);
        const vLen = interaction.localVel.length();
        if (vLen > 14.0) interaction.localVel.multiplyScalar(14.0 / vLen);
        if (vLen > 1.2) {
          interaction.gustDir.copy(interaction.localVel).normalize();
          interaction.gustTimer = 0.85;
        }
      }
      _tmpPrevHit.copy(_tmpHit);
      interaction.localPos.copy(_tmpHit);
      interaction.localNormal.set(0, 0, 1);
      pointerEngaged = true;
      reactionExpr = 3; // > < delighted wind eyes
      reactionHold = 0.85;
      return true;
    },
  );

  let prevElapsed = -1;
  let simElapsed = 0;
  let frameIndex = 0;
  let prevCamMatHash = 0;
  let lastDraws = 0;
  let lastTris = 0;
  let lastPasses = 0;
  let lastBwMb = 0;
  let currentQuality: GlobalConstraints['qualityTier'] = 'medium';

  // Initial character build
  rebuildCharacter('fox', 2560, 196608);

  function resolveTargetDensity(tier: GlobalConstraints['qualityTier']): { guides: number; strands: number } {
    const manual = String(params.density);
    const guides = tier === 'low' ? 1536 : 2560;
    if (manual !== 'auto') {
      return { guides, strands: parseInt(manual, 10) || 196608 };
    }
    if (tier === 'low') return { guides: 1536, strands: 65536 };
    if (tier === 'high') return { guides: 2560, strands: 262144 };
    return { guides: 2560, strands: 196608 };
  }

  const savedClear = new THREE.Color();

  return {
    id: 'foliage/groom-fur',
    auxiliary: stage.auxiliary,

    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam(key, value) {
      params[key] = value;
      if (key === 'renderMode' || key === 'view' || key === 'environment' || key === 'palette' || key === 'renderScale') {
        taaValid = false;
      }
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      currentQuality = constraints.qualityTier;
      const dt = prevElapsed < 0 ? 1 / 60 : Math.max(0.0, Math.min(0.05, elapsedSeconds - prevElapsed));
      prevElapsed = elapsedSeconds;
      if (constraints.animate) {
        simElapsed += dt;
      }

      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      baseUniforms.uLightDir.value.copy(lightDir);
      furUniforms.uLightDir.value.copy(lightDir);

      // Update interaction state & decay
      interaction.active = pointer.active && pointerEngaged;
      if (!interaction.active) {
        interaction.localVel.multiplyScalar(0.8);
      }
      if (interaction.gustTimer > 0) {
        interaction.gustTimer = Math.max(0, interaction.gustTimer - dt * 1.4);
      }
      if (reactionHold > 0 && !interaction.active) {
        reactionHold = Math.max(0, reactionHold - dt);
      }

      // Wireframe toggle
      baseColorMat.wireframe = constraints.showWireframe;
      furOitMat.wireframe = constraints.showWireframe;
      furDitherMat.wireframe = constraints.showWireframe;

      // Step Verlet guide physics when animating (or while actively petting/swiping!)
      if (physics && (constraints.animate || interaction.active)) {
        const furLength = Number(params.furLength);
        const windStrength = Number(params.windStrength);
        physics.step(dt > 0 ? dt : 1 / 60, simElapsed, furLength, windStrength, interaction);
      }
    },

    prepareFrame(_renderer: THREE.WebGLRenderer, constraints: GlobalConstraints) {
      currentQuality = constraints.qualityTier;
      const wantedKind: CharacterKind = params.character === 'monster' ? 'monster' : 'fox';
      const { guides, strands } = resolveTargetDensity(currentQuality);
      if (wantedKind !== activeKind || guides !== activeGuideCount || strands !== activeStrandCount) {
        rebuildCharacter(wantedKind, guides, strands);
      }
    },

    renderViewport(
      renderer: THREE.WebGLRenderer,
      camera: THREE.PerspectiveCamera,
      vp: ViewportRect,
      constraints: GlobalConstraints,
    ) {
      if (!physics) return;
      pointer.bind(renderer.domElement, camera, vp);

      // Default 1.0x renders at logical 1.0x (matching tateach.com + avoiding 4x HiDPI 2-MRT fillrate explosion; TAA smooths sub-pixels)
      // Selecting 1.25x / 1.5x enables true supersampling on any display
      const userScale = parseFloat(String(params.renderScale)) || 1.0;
      const effectiveScale = Math.min(2.0, Math.max(0.75, userScale));
      const targetW = Math.max(2, Math.floor(vp.width * effectiveScale));
      const targetH = Math.max(2, Math.floor(vp.height * effectiveScale));
      ensureTargets(targetW, targetH);

      const pal = getActivePalette();
      applyPaletteUniforms(pal);

      const studioMode = params.environment === 'studio';
      const viewIdx = VIEW_MAP[String(params.view)] ?? 0;
      const isGuideView = viewIdx === 5;
      const renderMode = String(params.renderMode);
      const useDither = renderMode === 'dither';
      const useTaa = renderMode === 'oit-taa' && !isGuideView;

      // Update stage transforms, lanterns, pedestal, monster props
      stage.updateStage(
        simElapsed,
        lightDir,
        studioMode,
        pal,
        activeKind,
        physics.headOffset,
        physics.headTilt,
        physics.headSquish,
      );

      // Update interactive petting cursor ring (zero GC allocation)
      if (interaction.active && interaction.mode === 'pet') {
        stage.cursorRing.visible = true;
        stage.cursorRing.position
          .copy(interaction.localPos)
          .addScaledVector(interaction.localNormal, 0.08);
        _tmpLook.copy(stage.cursorRing.position).add(interaction.localNormal);
        stage.cursorRing.lookAt(_tmpLook);
        stage.cursorRingMat.uniforms.uOpacity.value = 0.85;
      } else {
        stage.cursorRing.visible = false;
      }

      // Compute camera motion to adapt TAA history weight (prevents ghosting during orbit!)
      _tmpCamMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      const me = _tmpCamMatrix.elements;
      const camHash = me[0] + me[4] * 2.1 + me[8] * 3.3 + me[12] * 5.7 + me[13] * 7.1 + me[14] * 11.3;
      const camDelta = Math.abs(camHash - prevCamMatHash);
      prevCamMatHash = camHash;

      // Prepare jittered camera for TAA
      _tmpJitterCam.copy(camera);
      _tmpJitterCam.projectionMatrix.copy(camera.projectionMatrix);
      if (useTaa) {
        const [hx, hy] = HALTON_8[frameIndex & 7];
        const jx = ((hx - 0.5) * 1.45) / targetW;
        const jy = ((hy - 0.5) * 1.45) / targetH;
        _tmpJitterCam.projectionMatrix.elements[8] += jx * 2.0;
        _tmpJitterCam.projectionMatrix.elements[9] += jy * 2.0;
      }
      _tmpJitterCam.projectionMatrixInverse.copy(_tmpJitterCam.projectionMatrix).invert();

      // Head center view-space Z for OIT depth weighting
      _tmpHeadWorld.copy(stage.characterGroup.position);
      _tmpHeadView.copy(_tmpHeadWorld).applyMatrix4(camera.matrixWorldInverse);
      const headCenterZ = -_tmpHeadView.z;

      // Periodic natural eye blink + auto-reactive expression
      const blinkCycle = simElapsed % 4.4;
      const blink = blinkCycle > 4.22 ? Math.sin(((blinkCycle - 4.22) / 0.18) * Math.PI) : 0.0;
      let exprIdx = 0;
      if (params.expression === 'auto') {
        if (interaction.active || reactionHold > 0) {
          exprIdx = reactionExpr;
        } else if (Number(params.windStrength) >= 1.65) {
          exprIdx = 3;
        } else {
          exprIdx = 0;
        }
      } else {
        exprIdx = parseInt(String(params.expression), 10) || 0;
      }

      // Sync uniforms
      baseUniforms.uViewMode.value = viewIdx;
      baseUniforms.uSolidMode.value = isGuideView ? 1.0 : 0.0;
      baseColorMat.transparent = !isGuideView;
      baseColorMat.depthWrite = isGuideView;

      furUniforms.uBaseDepthTex.value = baseDepthRT!.texture;
      furUniforms.uViewportPx.value.set(targetW, targetH);
      furUniforms.uHeadCenterZ.value = headCenterZ;
      furUniforms.uClumpAmount.value = Number(params.clumpAmount);
      furUniforms.uWidthScale.value = activeStrandCount <= 65536 ? 1.25 : activeStrandCount >= 262144 ? 0.90 : 1.0;
      furUniforms.uDitherMode.value = useDither ? 1.0 : 0.0;
      furUniforms.uRimStrength.value = Number(params.rimStrength);
      furUniforms.uScatterStrength.value = Number(params.scatterStrength);
      furUniforms.uViewMode.value = viewIdx;
      furUniforms.uFramePhase.value = frameIndex % 64;

      for (const eye of [eyeL, eyeR]) {
        eye.mat.uniforms.uBaseDepthTex.value = baseDepthRT!.texture;
        eye.mat.uniforms.uViewportPx.value.set(targetW, targetH);
        eye.mat.uniforms.uExpression.value = exprIdx;
        eye.mat.uniforms.uBlink.value = blink;
        eye.mat.uniforms.uMonsterEye.value = activeKind === 'monster' ? 1.0 : 0.0;
      }

      renderer.getClearColor(savedClear);
      const savedAlpha = renderer.getClearAlpha();
      const info = renderer.info.render;
      const callsBefore = renderer.info.autoReset ? 0 : info.calls;
      const trisBefore = renderer.info.autoReset ? 0 : info.triangles;
      let passCount = 0;

      renderer.setScissorTest(false);

      // --- Pass 1: Soft Depth Prepass (inner plush core + monster horns/nose) ---
      renderer.setClearColor(0x000000, 0);
      renderer.setRenderTarget(baseDepthRT);
      renderer.clear(true, true, false);
      renderer.render(stage.depthScene, _tmpJitterCam);
      passCount++;

      // --- Pass 2: Opaque Scene (sky, pedestal, lanterns, monster props, inner plush core) ---
      renderer.setClearColor(0x090b16, 1);
      renderer.setRenderTarget(opaqueRT);
      renderer.clear(true, true, false);
      renderer.render(stage.opaqueScene, _tmpJitterCam);
      passCount++;

      let hdrSourceTex: THREE.Texture = opaqueRT!.texture;

      if (isGuideView) {
        // Diagnostic STEP 01: Update & overlay 2,560 guide curves directly onto opaqueRT
        physics.writeGuideLinePositions(stage.guideLinePosAttr.array as Float32Array);
        stage.guideLinePosAttr.needsUpdate = true;
        renderer.render(stage.guideScene, _tmpJitterCam);
        renderer.render(stage.eyeScene, _tmpJitterCam);
        passCount += 2;
        hdrSourceTex = opaqueRT!.texture;
      } else if (useDither) {
        // Comparison Path: 4× MSAA A2C Dithered Cutout rendered directly with depth test onto opaqueRT
        furMesh.material = furDitherMat;
        renderer.render(stage.furScene, _tmpJitterCam);
        renderer.render(stage.eyeScene, _tmpJitterCam);
        passCount += 2;
        hdrSourceTex = opaqueRT!.texture;
      } else {
        // --- Pass 3: 2-MRT Logarithmic-Transmission WBOIT Accumulation ---
        furMesh.material = furOitMat;
        renderer.setClearColor(0x000000, 0);
        renderer.setRenderTarget(oitRT);
        renderer.clear(true, false, false);
        renderer.render(stage.furScene, _tmpJitterCam);
        passCount++;

        // --- Pass 4: Exact Beer-Lambert Transmittance Resolve + Analytical SDF Eyes ---
        postUniforms.uOpaqueTex.value = opaqueRT!.texture;
        postUniforms.uAccumTex.value = oitRT!.textures[0];
        postUniforms.uOpticalTex.value = oitRT!.textures[1];
        renderer.setRenderTarget(resolvedRT);
        renderer.clear(true, false, false);
        renderer.render(resolvePass.scene, quadCam);
        renderer.render(stage.eyeScene, _tmpJitterCam);
        passCount += 2;
        hdrSourceTex = resolvedRT!.texture;
      }

      // --- Pass 5: Halton-8 Jittered 3x3 YCoCg Variance-Clamped TAA ---
      if (useTaa && taaA && taaB) {
        const movingCamera = camDelta > 0.002;
        const motionAmt = Math.min(1.0, physics.motionEnergy * 0.9 + (interaction.active ? 0.55 : 0.0));
        const histWeight = !taaValid ? 0.0 : movingCamera ? 0.16 : THREE.MathUtils.lerp(0.84, 0.42, motionAmt);

        postUniforms.uOpaqueTex.value = hdrSourceTex;
        postUniforms.uHistoryTex.value = taaA.texture;
        postUniforms.uTexelSize.value.set(1 / targetW, 1 / targetH);
        postUniforms.uHistoryWeight.value = histWeight;

        renderer.setRenderTarget(taaB);
        renderer.render(taaPass.scene, quadCam);
        passCount++;

        // Swap ping-pong TAA history
        const tmp = taaA;
        taaA = taaB;
        taaB = tmp;
        taaValid = true;
        hdrSourceTex = taaA.texture;
      }

      // --- Pass 6: Half-res Prefilter + Separable Bloom ---
      if (bloomA && bloomB) {
        postUniforms.uOpaqueTex.value = hdrSourceTex;
        postUniforms.uTexelSize.value.set(1 / targetW, 1 / targetH);
        renderer.setRenderTarget(bloomA);
        renderer.render(bloomPrePass.scene, quadCam);

        postUniforms.uOpaqueTex.value = bloomA.texture;
        postUniforms.uBlurDir.value.set(1 / bloomA.width, 0);
        renderer.setRenderTarget(bloomB);
        renderer.render(bloomBlurPass.scene, quadCam);

        postUniforms.uOpaqueTex.value = bloomB.texture;
        postUniforms.uBlurDir.value.set(0, 1 / bloomB.height);
        renderer.setRenderTarget(bloomA);
        renderer.render(bloomBlurPass.scene, quadCam);
        passCount += 3;
      }

      // --- Pass 7: Final ACES Filmic Tonemap -> Screen (strict Split/SBS viewport + scissor restore!) ---
      postUniforms.uOpaqueTex.value = hdrSourceTex;
      postUniforms.uBloomTex.value = bloomA!.texture;
      postUniforms.uBloomStrength.value = isGuideView ? 0.16 : 0.25;
      postUniforms.uExposure.value = 0.98;

      renderer.setRenderTarget(null);
      renderer.setClearColor(savedClear, savedAlpha);
      renderer.setScissorTest(true);
      renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
      renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);
      renderer.render(tonemapPass.scene, quadCam);
      passCount++;

      if (constraints.animate) {
        frameIndex++;
      }

      lastPasses = passCount;
      lastDraws = info.calls - callsBefore;
      lastTris = info.triangles - trisBefore;
      // Bandwidth estimate across full-res RGBA16F passes + half-res bloom
      const fullBytes = targetW * targetH * 8;
      const bwBytes = fullBytes * (useDither ? 4.5 : useTaa ? 10.5 : 8.5);
      lastBwMb = Number((bwBytes / (1024 * 1024)).toFixed(2));
    },

    getStats(): RuntimeStats {
      const viewIdx = VIEW_MAP[String(params.view)] ?? 0;
      const modeTag =
        params.renderMode === 'dither'
          ? '4× A2C 抖动'
          : params.renderMode === 'oit'
            ? '单帧对数 OIT'
            : '2-MRT OIT + TAA';
      const interactHint =
        params.interactMode === 'wind' ? '左键划屏吹风 / Swipe Wind' : '左键轻抚拨毛 / Pet Fur';
      return {
        passes: lastPasses,
        drawCalls: lastDraws,
        triangles: lastTris,
        activeRtCount: params.renderMode === 'oit-taa' ? 8 : 6,
        estimatedRtBandwidthMb: lastBwMb,
        shadowMapRes: null,
        diagnostic: VIEW_HINTS[viewIdx],
        note: `${activeGuideCount} 引导丝 → ${(activeStrandCount / 1000).toFixed(0)}K 发丝 · ${modeTag} · ${interactHint}`,
      };
    },

    dispose() {
      pointer.dispose();
      disposeTargets();
      baseGeo?.dispose();
      strandGeo?.dispose();
      physics?.dispose();
      baseColorMat.dispose();
      baseDepthMat.dispose();
      furOitMat.dispose();
      furDitherMat.dispose();
      eyeGeo.dispose();
      eyeL.mat.dispose();
      eyeR.mat.dispose();
      quadGeo.dispose();
      resolvePass.mat.dispose();
      taaPass.mat.dispose();
      bloomPrePass.mat.dispose();
      bloomBlurPass.mat.dispose();
      tonemapPass.mat.dispose();
      stage.dispose();
    },
  };
}
