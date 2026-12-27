import * as THREE from 'three';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import { surfacePointer } from '@shared/harness/surface-pointer';
import { stats } from '@shared/harness/lab-controls';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import transVertSrc from './core/transmissive.vert.glsl?raw';
import transFragSrc from './core/transmissive.frag.glsl?raw';

const ID = 'gi-reflections/parallax-ice-and-frosted-glass';

const BG_VERT = /* glsl */ `
precision highp float;
in vec3 position;
in vec2 uv;
out vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// High-contrast studio gallery backdrop rendered behind the ice monolith & wired glass (into mipmapped sceneRT!)
const BG_FRAG = /* glsl */ `
precision highp float;
in vec2 vUv;
uniform vec2 uRes;
uniform vec2 uOrb1Ndc; // Warm incandescent orange-red orb (matching #71 final_step_517.png!)
uniform vec2 uOrb2Ndc; // Deep luminous violet-indigo orb (matching #71 final_step_517.png!)
uniform float uTime;
out vec4 fragColor;

void main() {
  float aspect = uRes.x / max(1.0, uRes.y);
  vec2 p = (vUv * 2.0 - 1.0) * vec2(aspect, 1.0);

  // Dark cool-teal architectural gallery gradient
  vec3 col = mix(vec3(0.014, 0.036, 0.072), vec3(0.032, 0.095, 0.145), clamp((p.x * 0.35 + p.y * 0.45) + 0.5, 0.0, 1.0));

  // Subtle architectural gallery vertical light bars & floor grid so refraction distortion reads crisply!
  float bars = smoothstep(0.92, 0.99, abs(sin(p.x * 5.2))) * smoothstep(-0.85, 0.85, p.y);
  col += vec3(0.04, 0.12, 0.18) * bars * 0.65;

  // Glowing geometric ring motif behind the glass (echoing crisp shapes refracted in #71!)
  float ringD = abs(length(p - vec2(0.0, 0.02)) - 0.58);
  col += vec3(0.14, 0.42, 0.54) * smoothstep(0.045, 0.008, ringD) * 0.65;

  // Glowing Orb 1: Incandescent Orange-Red Disc with Warm Yellow-Cream Core (exact #71 palette!)
  vec2 o1 = uOrb1Ndc * vec2(aspect, 1.0);
  float d1 = length(p - o1);
  vec3 orb1 = vec3(1.15, 0.30, 0.06) * (1.0 - smoothstep(0.24, 0.38, d1))
            + vec3(1.25, 0.88, 0.36) * (1.0 - smoothstep(0.06, 0.22, d1))
            + vec3(0.95, 0.26, 0.05) * exp(-d1 * d1 * 4.5) * 0.55;

  // Glowing Orb 2: Vivid Luminous Violet-Purple Disc (exact #71 palette!)
  vec2 o2 = uOrb2Ndc * vec2(aspect, 1.0);
  float d2 = length(p - o2);
  vec3 orb2 = vec3(0.46, 0.14, 1.10) * (1.0 - smoothstep(0.20, 0.34, d2))
            + vec3(0.74, 0.42, 1.20) * (1.0 - smoothstep(0.04, 0.16, d2))
            + vec3(0.38, 0.12, 0.95) * exp(-d2 * d2 * 5.0) * 0.48;

  // Third soft icy-cyan accent behind the left glacial ice block!
  vec2 o3 = vec2(-0.68 * aspect * 0.65, 0.18 + sin(uTime * 0.6) * 0.14);
  float d3 = length(p - o3);
  vec3 orb3 = vec3(0.12, 0.72, 1.05) * (1.0 - smoothstep(0.14, 0.30, d3)) * 0.85
            + vec3(0.65, 0.95, 1.0) * exp(-d3 * d3 * 8.0) * 0.55;

  col += orb1 + orb2 + orb3;
  fragColor = vec4(col, 1.0);
}
`;

// Sculpted Rounded-Bevel Ice Block Geometry (smooth normals along rounded bevels catch crisp glacial rim light!)
function buildBeveledIceCube(size = 1.72, bevel = 0.14, segs = 14): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(size, size, size, segs, segs, segs);
  const pos = geo.getAttribute('position');
  const half = size * 0.5;
  const inner = half - bevel;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const cx = THREE.MathUtils.clamp(x, -inner, inner);
    const cy = THREE.MathUtils.clamp(y, -inner, inner);
    const cz = THREE.MathUtils.clamp(z, -inner, inner);
    const dx = x - cx;
    const dy = y - cy;
    const dz = z - cz;
    const len = Math.hypot(dx, dy, dz);
    if (len > 1e-5) {
      const s = bevel / len;
      pos.setXYZ(i, cx + dx * s, cy + dy * s, cz + dz * s);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

export function createParallaxIceAndFrostedGlassRuntime(): TechniqueRuntime {
  const params: Record<string, number | boolean | string> = {
    view: '0',
    showcaseMode: '0', // 0: Dual Showcase (Ice + Wired Glass), 1: Glacial Ice Focus (#37), 2: Full-Pane Wired Glass (#71)
    roughness: 0.56,
    refractStrength: 1.05,
    crackDepth: 1.15,
    wireDensity: 11,
    flutedRibs: 0.0,
    animateOrbs: true,
  };

  // Offscreen 0.75x Mipmapped Grab Target (NO setViewport after setRenderTarget!)
  let sceneRT: THREE.WebGLRenderTarget | null = null;
  let rtW = 0;
  let rtH = 0;

  function ensureSceneRT(w: number, h: number) {
    const tw = Math.max(64, Math.round(w * 0.75));
    const th = Math.max(64, Math.round(h * 0.75));
    if (sceneRT && rtW === tw && rtH === th) return;
    sceneRT?.dispose();
    sceneRT = new THREE.WebGLRenderTarget(tw, th, {
      type: THREE.UnsignedByteType,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: true,
      depthBuffer: false,
      stencilBuffer: false,
    });
    rtW = tw;
    rtH = th;
  }

  // Background Studio Scene (rendered BOTH into mipmapped sceneRT and as main backdrop!)
  const bgGeo = new THREE.PlaneGeometry(2, 2);
  const bgMat = createRawGLSL3Material({
    vertexShader: BG_VERT,
    fragmentShader: BG_FRAG,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uRes: { value: new THREE.Vector2(800, 600) },
      uOrb1Ndc: { value: new THREE.Vector2(0.32, -0.06) },
      uOrb2Ndc: { value: new THREE.Vector2(-0.08, -0.14) },
      uTime: { value: 0 },
    },
  });
  const bgScene = new THREE.Scene();
  bgScene.add(new THREE.Mesh(bgGeo, bgMat));
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
  orthoCam.position.z = 1;

  // Main 3D Transmissive Showcase Scene
  const mainScene = new THREE.Scene();

  function makeTransmissiveMat(matType: number) {
    return createRawGLSL3Material({
      vertexShader: transVertSrc,
      fragmentShader: transFragSrc,
      uniforms: {
        uSceneTex: { value: null },
        uCamPos: { value: new THREE.Vector3() },
        uRes: { value: new THREE.Vector2(800, 600) },
        uVpOrigin: { value: new THREE.Vector2(0, 0) },
        uTime: { value: 0 },
        uMaterialType: { value: matType },
        uRoughness: { value: 0.56 },
        uRefractStrength: { value: 1.05 },
        uCrackDepth: { value: 1.15 },
        uWireDensity: { value: 11.0 },
        uFlutedRibs: { value: 0.0 },
        uViewMode: { value: 0 },
        uObjRight: { value: new THREE.Vector3(1, 0, 0) },
        uObjUp: { value: new THREE.Vector3(0, 1, 0) },
        uObjFwd: { value: new THREE.Vector3(0, 0, 1) },
      },
    });
  }

  // Left Hero: Beveled Parallax Glacial Ice Monolith (#37 / #216)
  const iceGeo = buildBeveledIceCube(1.76, 0.15, 14);
  const iceMat = makeTransmissiveMat(0);
  const iceMesh = new THREE.Mesh(iceGeo, iceMat);
  mainScene.add(iceMesh);

  // Right Hero: Architectural Wired & Fluted Frosted Glass Partition (#71)
  const glassGeo = new THREE.BoxGeometry(2.45, 2.55, 0.12, 1, 1, 1);
  const glassMat = makeTransmissiveMat(1);
  const glassMesh = new THREE.Mesh(glassGeo, glassMat);
  mainScene.add(glassMesh);

  // Interactive LMB Orb Dragging behind the Ice & Wired Glass via Agent.md surfacePointer!
  const orbTarget = new THREE.Vector2(0.32, -0.06);
  const orb1Curr = new THREE.Vector2(0.32, -0.06);
  const orb2Curr = new THREE.Vector2(-0.08, -0.14);
  let userDraggingOrb = false;

  const pointer = surfacePointer(
    () => true,
    (_raycaster, _first, ndc) => {
      orbTarget.set(THREE.MathUtils.clamp(ndc.x, -0.9, 0.9), THREE.MathUtils.clamp(ndc.y, -0.85, 0.85));
      userDraggingOrb = true;
      return true;
    },
  );

  const rVec = new THREE.Vector3();
  const uVec = new THREE.Vector3();
  const fVec = new THREE.Vector3();

  return {
    id: ID,

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'view',
          label: '折射与视差诊断 / View',
          type: 'select',
          options: [
            { label: '完整多层视差冰晶 + 夹丝磨砂玻璃 / Full Ice & Frosted Glass', value: '0' },
            { label: '分屏：硬件 Mip 磨砂模糊（左）vs 锐利抓屏（右） / Rough Mip vs Sharp', value: '1' },
            { label: '冰体 4 层 Snell 视差内部裂纹分层 / Ice 4-Layer Parallax Cracks', value: '2' },
            { label: '屏幕空间折射偏移与色散场热图 / Refraction Shift Heatmap', value: '3' },
            { label: '夹丝菱形钢网与磨砂微粒法线层 / Wire Lattice & Frost Normal', value: '4' },
          ],
          defaultValue: '0',
        },
        {
          key: 'showcaseMode',
          label: '展示布局 / Showcase Layout',
          type: 'select',
          options: [
            { label: '双材质同台对比（冰块 + 夹丝玻璃） / Dual Showcase', value: '0' },
            { label: '单品特写：多层视差冰晶（#37） / Parallax Ice Focus', value: '1' },
            { label: '单品特写：大画幅夹丝磨砂玻璃（#71） / Wired Frosted Glass Focus', value: '2' },
          ],
          defaultValue: '0',
        },
        { key: 'roughness', label: '磨砂粗糙度与 Mip 模糊 / Frost Roughness', type: 'number', min: 0.0, max: 1.0, step: 0.02, defaultValue: 0.56 },
        { key: 'refractStrength', label: '折射畸变与色散强度 / Refraction & Dispersion', type: 'number', min: 0.0, max: 2.0, step: 0.05, defaultValue: 1.05 },
        { key: 'crackDepth', label: '冰体内部裂纹视差纵深 / Ice Crack Parallax', type: 'number', min: 0.0, max: 2.0, step: 0.05, defaultValue: 1.15 },
        { key: 'wireDensity', label: '夹丝菱形金属网密度 / Wire Mesh Density', type: 'number', min: 4, max: 22, step: 1, defaultValue: 11 },
        { key: 'flutedRibs', label: '长虹竖向压花波纹 / Fluted Glass Ribs', type: 'number', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.0 },
        { key: 'animateOrbs', label: '背景彩光球自动巡游 / Animate Light Orbs', type: 'boolean', defaultValue: true },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      const mode = Number(params.showcaseMode ?? 0);
      const t = constraints.animate ? elapsedSeconds : 0;

      // Layout modes: Dual Showcase vs Ice Focus vs Full-Pane Wired Glass (#71!)
      if (mode === 1) {
        iceMesh.visible = true;
        glassMesh.visible = false;
        iceMesh.position.set(0.0, 0.0, 0.0);
        iceMesh.scale.setScalar(1.30);
        iceMesh.rotation.set(0.32 + Math.sin(t * 0.45) * 0.14, 0.58 + t * 0.28, 0.12);
      } else if (mode === 2) {
        iceMesh.visible = false;
        glassMesh.visible = true;
        glassMesh.position.set(0.0, 0.0, 0.2);
        glassMesh.scale.set(2.15, 1.48, 1.0);
        glassMesh.rotation.set(0.0, Math.sin(t * 0.38) * 0.12, 0.0);
      } else {
        iceMesh.visible = true;
        glassMesh.visible = true;
        iceMesh.position.set(-1.58, 0.0, 0.15);
        iceMesh.scale.setScalar(1.0);
        iceMesh.rotation.set(0.30 + Math.sin(t * 0.45) * 0.12, 0.56 + t * 0.24, 0.10);

        glassMesh.position.set(1.25, 0.0, 0.05);
        glassMesh.scale.set(1.0, 1.0, 1.0);
        glassMesh.rotation.set(0.0, -0.14 + Math.sin(t * 0.35) * 0.10, 0.0);
      }

      if (params.animateOrbs && constraints.animate && !userDraggingOrb) {
        orbTarget.set(0.30 + Math.sin(t * 0.55) * 0.22, -0.05 + Math.cos(t * 0.42) * 0.18);
      }
      orb1Curr.lerp(orbTarget, 0.14);
      orb2Curr.lerp(new THREE.Vector2(orbTarget.x - 0.42, -orbTarget.y * 0.7 - 0.12), 0.10);

      bgMat.uniforms.uOrb1Ndc.value.copy(orb1Curr);
      bgMat.uniforms.uOrb2Ndc.value.copy(orb2Curr);
      bgMat.uniforms.uTime.value = t;

      const rough = Number(params.roughness ?? 0.56);
      const refr = Number(params.refractStrength ?? 1.05);
      const crack = Number(params.crackDepth ?? 1.15);
      const wire = Number(params.wireDensity ?? 11);
      const flute = Number(params.flutedRibs ?? 0.0);
      const viewMode = Number(params.view ?? 0);

      for (const m of [iceMat, glassMat]) {
        m.uniforms.uTime.value = t;
        m.uniforms.uRoughness.value = rough;
        m.uniforms.uRefractStrength.value = refr;
        m.uniforms.uCrackDepth.value = crack;
        m.uniforms.uWireDensity.value = wire;
        m.uniforms.uFlutedRibs.value = flute;
        m.uniforms.uViewMode.value = viewMode;
      }
    },

    prepareFrame() {},

    renderViewport(
      renderer: THREE.WebGLRenderer,
      camera: THREE.PerspectiveCamera,
      vp: ViewportRect,
    ) {
      pointer.bind(renderer.domElement, camera, vp);
      const dpr = renderer.getPixelRatio();
      const fullW = Math.max(8, Math.round(vp.width * dpr));
      const fullH = Math.max(8, Math.round(vp.height * dpr));
      ensureSceneRT(fullW, fullH);

      const prevTarget = renderer.getRenderTarget();
      const prevScissor = renderer.getScissorTest();
      const prevAutoClear = renderer.autoClear;

      // Pass 1: Render background studio into 0.75x mipmapped sceneRT (NO setViewport after setRenderTarget!)
      renderer.setScissorTest(false);
      bgMat.uniforms.uRes.value.set(rtW, rtH);
      renderer.setRenderTarget(sceneRT!);
      renderer.render(bgScene, orthoCam);

      // Pass 2: Main Canvas (Backdrop + Transmissive Parallax Ice Monolith + Wired Frosted Glass)
      renderer.setRenderTarget(prevTarget);
      renderer.setScissorTest(prevScissor);
      renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
      renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);
      renderer.autoClear = false;
      renderer.clear(false, true, false);

      bgMat.uniforms.uRes.value.set(fullW, fullH);
      renderer.render(bgScene, orthoCam);

      camera.updateMatrixWorld();
      const vpOx = Math.round(vp.x * dpr);
      const vpOy = Math.round(vp.y * dpr);

      iceMesh.updateMatrixWorld(true);
      iceMesh.matrixWorld.extractBasis(rVec, uVec, fVec);
      iceMat.uniforms.uSceneTex.value = sceneRT!.texture;
      iceMat.uniforms.uCamPos.value.copy(camera.position);
      iceMat.uniforms.uRes.value.set(fullW, fullH);
      iceMat.uniforms.uVpOrigin.value.set(vpOx, vpOy);
      iceMat.uniforms.uObjRight.value.copy(rVec.normalize());
      iceMat.uniforms.uObjUp.value.copy(uVec.normalize());
      iceMat.uniforms.uObjFwd.value.copy(fVec.normalize());

      glassMesh.updateMatrixWorld(true);
      glassMesh.matrixWorld.extractBasis(rVec, uVec, fVec);
      glassMat.uniforms.uSceneTex.value = sceneRT!.texture;
      glassMat.uniforms.uCamPos.value.copy(camera.position);
      glassMat.uniforms.uRes.value.set(fullW, fullH);
      glassMat.uniforms.uVpOrigin.value.set(vpOx, vpOy);
      glassMat.uniforms.uObjRight.value.copy(rVec.normalize());
      glassMat.uniforms.uObjUp.value.copy(uVec.normalize());
      glassMat.uniforms.uObjFwd.value.copy(fVec.normalize());

      renderer.render(mainScene, camera);

      renderer.autoClear = prevAutoClear;
    },

    getStats(): RuntimeStats {
      const rtMb = rtW && rtH ? (rtW * rtH * 4 * 1.333) / 1048576 : 0;
      return {
        ...stats(2, 4, Math.round(iceGeo.getAttribute('position').count / 3) + 14, 1, rtMb),
        note: '0.75× 硬件 Mipmap 粗糙抓屏折射 + 4 层 Snell 视差冰裂纹 + 45° 嵌入菱形夹丝磨砂玻璃 · 左键拖动背后彩光球',
      };
    },

    dispose() {
      pointer.dispose();
      sceneRT?.dispose();
      bgGeo.dispose();
      iceGeo.dispose();
      glassGeo.dispose();
      bgMat.dispose();
      iceMat.dispose();
      glassMat.dispose();
    },
  };
}
