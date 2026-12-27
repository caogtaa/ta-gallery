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
import cocoonVertSrc from './core/cocoon.vert.glsl?raw';
import cocoonFragSrc from './core/cocoon.frag.glsl?raw';

const ID = 'npr/silk-thin-shell-translucency';
const SHELL_LAYERS = 14;

const STRAND_VERT = /* glsl */ `
precision highp float;
in vec3 position;
in float aAlpha;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
out float vAlpha;
out vec3 vWorldPos;
void main() {
  vAlpha = aAlpha;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const STRAND_FRAG = /* glsl */ `
precision highp float;
in float vAlpha;
in vec3 vWorldPos;
uniform vec3 uTint;
uniform float uOpacity;
out vec4 fragColor;
void main() {
  fragColor = vec4(uTint, vAlpha * uOpacity);
}
`;

function hash1(n: number, s: number): number {
  const x = Math.sin(n * 127.1 + s * 311.7) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Builds a plump organic silkworm cocoon (bare thin-shell core + 14 concentric radial 3D silk fiber shells
 * packed into 1 single DrawCall via per-vertex `aShellLayer`!) matching #78 final_step_561.png!
 */
function buildLayeredCocoonGeometry(): { geo: THREE.BufferGeometry; shellPts: THREE.Vector3[]; shellNrms: THREE.Vector3[] } {
  // Base organic silkworm cocoon profile (height 2.30, radius 0.84, gentle natural equatorial waist!)
  const baseGeo = new THREE.SphereGeometry(0.84, 56, 44);
  const bPos = baseGeo.getAttribute('position');
  for (let i = 0; i < bPos.count; i++) {
    let x = bPos.getX(i);
    let y = bPos.getY(i) * 1.42; // Plump elongated silkworm oval
    let z = bPos.getZ(i);
    // Subtle natural silkworm cocoon waist pinch near equator + gentle organic asymmetry
    const waist = 1.0 - 0.055 * Math.exp(-Math.pow(y / 0.42, 2.0));
    const lump = 1.0 + 0.025 * Math.sin(x * 3.4 + y * 2.1) * Math.cos(z * 3.1 - y * 1.7);
    x *= waist * lump;
    z *= waist * lump * 0.96;
    bPos.setXYZ(i, x, y, z);
  }
  baseGeo.computeVertexNormals();

  // Sample outer anchor points for loose 3D flyaway silk filaments
  const shellPts: THREE.Vector3[] = [];
  const shellNrms: THREE.Vector3[] = [];
  const bn = baseGeo.getAttribute('normal');
  for (let i = 0; i < bPos.count; i += 4) {
    shellPts.push(new THREE.Vector3(bPos.getX(i), bPos.getY(i), bPos.getZ(i)));
    shellNrms.push(new THREE.Vector3(bn.getX(i), bn.getY(i), bn.getZ(i)).normalize());
  }

  const nonIdx = baseGeo.toNonIndexed();
  baseGeo.dispose();

  const srcPos = nonIdx.getAttribute('position');
  const srcNrm = nonIdx.getAttribute('normal');
  const srcUv = nonIdx.getAttribute('uv');
  const vCount = srcPos.count;
  const totalLayers = SHELL_LAYERS + 1; // Layer 0 = bare thin shell, Layers 1..14 = outer micro-fiber shells

  const positions = new Float32Array(vCount * totalLayers * 3);
  const normals = new Float32Array(vCount * totalLayers * 3);
  const uvs = new Float32Array(vCount * totalLayers * 2);
  const layers = new Float32Array(vCount * totalLayers);

  for (let l = 0; l < totalLayers; l++) {
    const lf = l / SHELL_LAYERS;
    const baseOff = l * vCount;
    for (let i = 0; i < vCount; i++) {
      const dst = baseOff + i;
      positions[dst * 3] = srcPos.getX(i);
      positions[dst * 3 + 1] = srcPos.getY(i);
      positions[dst * 3 + 2] = srcPos.getZ(i);
      normals[dst * 3] = srcNrm.getX(i);
      normals[dst * 3 + 1] = srcNrm.getY(i);
      normals[dst * 3 + 2] = srcNrm.getZ(i);
      uvs[dst * 2] = srcUv.getX(i);
      uvs[dst * 2 + 1] = srcUv.getY(i);
      layers[dst] = lf;
    }
  }
  nonIdx.dispose();

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.setAttribute('aShellLayer', new THREE.BufferAttribute(layers, 1));
  merged.computeBoundingSphere();
  return { geo: merged, shellPts, shellNrms };
}

/**
 * Builds 460 delicate 3D curved flyaway silk filaments curling loosely around the outer cocoon silhouette
 * (signature wispy halo of #78 final_step_561.png!).
 */
function buildFlyawayStrandsGeometry(shellPts: THREE.Vector3[], shellNrms: THREE.Vector3[]): THREE.BufferGeometry {
  const strandCount = 420;
  const segsPerStrand = 10;
  const totalVerts = strandCount * segsPerStrand * 2;
  const pos = new Float32Array(totalVerts * 3);
  const alpha = new Float32Array(totalVerts);

  let ptr = 0;
  let aPtr = 0;
  const t1 = new THREE.Vector3();
  const t2 = new THREE.Vector3();
  const cur = new THREE.Vector3();
  const nxt = new THREE.Vector3();

  for (let s = 0; s < strandCount; s++) {
    const idx = Math.floor(hash1(s, 3.7) * shellPts.length) % shellPts.length;
    const p0 = shellPts[idx];
    const n0 = shellNrms[idx];

    const ref = Math.abs(n0.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    t1.crossVectors(ref, n0).normalize();
    t2.crossVectors(n0, t1).normalize();

    const dirAng = hash1(s, 9.1) * Math.PI * 2;
    const curlSign = hash1(s, 17.3) > 0.5 ? 1 : -1;
    const archLen = 0.22 + hash1(s, 23.9) * 0.28;
    const liftH = 0.015 + hash1(s, 31.3) * 0.095;

    for (let k = 0; k < segsPerStrand; k++) {
      const f0 = k / segsPerStrand;
      const f1 = (k + 1) / segsPerStrand;
      const evalPt = (f: number, out: THREE.Vector3) => {
        const a = dirAng + curlSign * f * 1.45;
        const along = (f - 0.5) * archLen;
        const lift = Math.sin(f * Math.PI) * liftH + 0.03;
        out.copy(p0)
          .addScaledVector(n0, lift)
          .addScaledVector(t1, Math.cos(a) * along)
          .addScaledVector(t2, Math.sin(a) * along);
      };
      evalPt(f0, cur);
      evalPt(f1, nxt);

      pos[ptr++] = cur.x; pos[ptr++] = cur.y; pos[ptr++] = cur.z;
      pos[ptr++] = nxt.x; pos[ptr++] = nxt.y; pos[ptr++] = nxt.z;
      alpha[aPtr++] = Math.sin(f0 * Math.PI) * 0.85;
      alpha[aPtr++] = Math.sin(f1 * Math.PI) * 0.85;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
  return geo;
}

/** 24 glistening fanned suspension anchor silk threads rising from the cocoon crown to the top void! */
function buildAnchorThreadsGeometry(): THREE.BufferGeometry {
  const count = 24;
  const pos = new Float32Array(count * 2 * 3);
  const alpha = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const ang = hash1(i, 4.1) * Math.PI * 2;
    const rBot = 0.14 + hash1(i, 11.7) * 0.48;
    const bx = Math.cos(ang) * rBot;
    const bz = Math.sin(ang) * rBot;
    const by = 0.92 + Math.cos(rBot * 1.6) * 0.24;

    const tx = bx * 0.45 + (hash1(i, 29.3) - 0.5) * 0.55;
    const tz = bz * 0.45 + (hash1(i, 41.9) - 0.5) * 0.45;
    const ty = 4.6;

    pos[i * 6] = bx; pos[i * 6 + 1] = by; pos[i * 6 + 2] = bz;
    pos[i * 6 + 3] = tx; pos[i * 6 + 4] = ty; pos[i * 6 + 5] = tz;
    alpha[i * 2] = 0.55;
    alpha[i * 2 + 1] = 0.10;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1));
  return geo;
}

export function createSilkThinShellTranslucencyRuntime(): TechniqueRuntime {
  const params: Record<string, number | boolean | string> = {
    view: '0',
    cocoonMode: '0', // 0: 单茧 (Single Hero Cocoon matching final_step_561.png), 1: 群茧 (5-Cocoon Suspended Cluster)
    translucency: 1.20,
    fiberHeight: 0.105,
    fiberDensity: 1.10,
    sheenGain: 1.15,
    action: 'keep',
  };

  const mainScene = new THREE.Scene();
  const { geo: cocoonGeo, shellPts, shellNrms } = buildLayeredCocoonGeometry();
  const flyawayGeo = buildFlyawayStrandsGeometry(shellPts, shellNrms);
  const anchorGeo = buildAnchorThreadsGeometry();

  interface CocoonUnit {
    pivot: THREE.Group;
    mat: THREE.RawShaderMaterial;
    strandMat: THREE.RawShaderMaterial;
    anchorMat: THREE.RawShaderMaterial;
    basePos: THREE.Vector3;
    baseTiltZ: number;
    phase: number;
    scale: number;
  }

  const units: CocoonUnit[] = [];
  const specs: { pos: [number, number, number]; tiltZ: number; scale: number; tint: [number, number, number]; phase: number }[] = [
    // Unit 0: Hero suspended golden-ivory cocoon matching #78 final_step_561.png!
    { pos: [0.0, 0.0, 0.0], tiltZ: 0.22, scale: 1.0, tint: [1.0, 0.96, 0.88], phase: 0.0 },
    // Units 1..4: Multi-cocoon depth cluster ("群茧" in warm gold, pale ivory-silver, muted taupe)
    { pos: [-2.1, 0.35, -1.6], tiltZ: -0.18, scale: 0.78, tint: [0.95, 0.96, 1.0], phase: 1.4 },
    { pos: [2.0, -0.25, -1.2], tiltZ: 0.16, scale: 0.82, tint: [1.0, 0.84, 0.62], phase: 2.7 },
    { pos: [-1.15, -0.65, -2.8], tiltZ: 0.12, scale: 0.68, tint: [0.78, 0.72, 0.66], phase: 4.1 },
    { pos: [1.35, 0.72, -2.5], tiltZ: -0.15, scale: 0.72, tint: [0.98, 0.92, 0.84], phase: 5.2 },
  ];

  for (const sp of specs) {
    const pivot = new THREE.Group();
    pivot.position.set(sp.pos[0], sp.pos[1] + 2.8, sp.pos[2]); // Swing around high ceiling suspension anchor!

    const holder = new THREE.Group();
    holder.position.set(0, -2.8, 0);
    holder.scale.setScalar(sp.scale);
    pivot.add(holder);

    const mat = createRawGLSL3Material({
      vertexShader: cocoonVertSrc,
      fragmentShader: cocoonFragSrc,
      transparent: true,
      depthWrite: true,
      uniforms: {
        uCamPos: { value: new THREE.Vector3() },
        uRes: { value: new THREE.Vector2(800, 600) },
        uVpOrigin: { value: new THREE.Vector2(0, 0) },
        uKeyLightDir: { value: new THREE.Vector3(-0.84, 0.50, 0.22).normalize() },
        uBackLightDir: { value: new THREE.Vector3(0.55, 0.12, -0.82).normalize() },
        uBaseTint: { value: new THREE.Vector3(...sp.tint) },
        uTranslucency: { value: 1.20 },
        uFiberHeight: { value: 0.105 },
        uFiberDensity: { value: 1.10 },
        uSheenGain: { value: 1.15 },
        uTime: { value: 0 },
        uViewMode: { value: 0 },
      },
    });
    const mesh = new THREE.Mesh(cocoonGeo, mat);
    holder.add(mesh);

    const strandMat = createRawGLSL3Material({
      vertexShader: STRAND_VERT,
      fragmentShader: STRAND_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
      uniforms: {
        uTint: { value: new THREE.Vector3(sp.tint[0] * 0.88, sp.tint[1] * 0.78, sp.tint[2] * 0.62) },
        uOpacity: { value: 0.26 },
      },
    });
    const strands = new THREE.LineSegments(flyawayGeo, strandMat);
    holder.add(strands);

    const anchorMat = createRawGLSL3Material({
      vertexShader: STRAND_VERT,
      fragmentShader: STRAND_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTint: { value: new THREE.Vector3(0.92, 0.90, 0.84) },
        uOpacity: { value: 0.48 },
      },
    });
    const anchors = new THREE.LineSegments(anchorGeo, anchorMat);
    holder.add(anchors);

    mainScene.add(pivot);
    units.push({
      pivot,
      mat,
      strandMat,
      anchorMat,
      basePos: new THREE.Vector3(...sp.pos),
      baseTiltZ: sp.tiltZ,
      phase: sp.phase,
      scale: sp.scale,
    });
  }

  // Real Damped Spring-Pendulum Physics + LMB Push/Drag ("轻推" & Pendulum Sway matching #78!)
  let swingZ = 0.22;
  let swingX = 0.04;
  let velZ = 0.0;
  let velX = 0.0;
  let dropOffsetY = 0.0;
  let dropVelY = 0.0;
  let prevNdcX = 0;
  let prevNdcY = 0;
  let dragging = false;

  const pointer = surfacePointer(
    () => true,
    (_raycaster, first, ndc) => {
      if (first || !dragging) {
        // Short click gives a gentle pendulum nudge ("轻推")!
        velZ += (ndc.x >= 0 ? -1 : 1) * 1.15;
        velX += 0.35;
        dragging = true;
      } else {
        const dx = ndc.x - prevNdcX;
        const dy = ndc.y - prevNdcY;
        velZ += dx * 12.0;
        velX -= dy * 8.0;
      }
      prevNdcX = ndc.x;
      prevNdcY = ndc.y;
      return true;
    },
  );

  let prevElapsed = 0;
  let simTime = 0;

  return {
    id: ID,

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'view',
          label: '蚕茧丝光与薄壳诊断 / View',
          type: 'select',
          options: [
            { label: '完整薄壳透光与三维丝光纤维 / Full Silk Cocoon', value: '0' },
            { label: '分屏：三维微纤维壳（左）vs 裸茧薄壳（右） / Fiber Shell vs Bare Shell', value: '1' },
            { label: '薄壳壁厚与背面透射热图 / Thin-Shell Thickness & Transmission', value: '2' },
            { label: '编织蚕丝各向异性高光层 / Anisotropic Woven Silk Sheen', value: '3' },
            { label: '纯外部 14 层微纤维轮廓壳 / Outer 3D Fiber Shells Only', value: '4' },
          ],
          defaultValue: '0',
        },
        {
          key: 'cocoonMode',
          label: '展示模式（#78 原版双模式） / Cocoon Layout',
          type: 'select',
          options: [
            { label: '单茧（悬挂特写 · 默认） / Single Hero Cocoon', value: '0' },
            { label: '群茧（景深多色蚕茧群） / Multi-Cocoon Cluster', value: '1' },
          ],
          defaultValue: '0',
        },
        {
          key: 'action',
          label: '物理互动 / Pendulum Action',
          type: 'select',
          options: [
            { label: '自然微摆 / Natural Sway', value: 'keep' },
            { label: '轻推回摆 / Gentle Nudge', value: 'nudge' },
            { label: '重新悬垂掉落 / Drop & Bounce', value: 'drop' },
          ],
          defaultValue: 'keep',
        },
        { key: 'translucency', label: '薄壳透光与内暖微光 / Thin-Shell Translucency', type: 'number', min: 0.0, max: 2.2, step: 0.05, defaultValue: 1.20 },
        { key: 'fiberHeight', label: '三维丝纤维毛绒厚度 / 3D Fiber Shell Height', type: 'number', min: 0.02, max: 0.22, step: 0.005, defaultValue: 0.105 },
        { key: 'fiberDensity', label: '微纤维密度 / Micro-Fiber Density', type: 'number', min: 0.4, max: 1.8, step: 0.05, defaultValue: 1.10 },
        { key: 'sheenGain', label: '编织丝光各向异性强度 / Woven Silk Sheen', type: 'number', min: 0.0, max: 2.0, step: 0.05, defaultValue: 1.15 },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
      if (key === 'action') {
        if (value === 'nudge') {
          velZ += 1.45;
          velX += 0.42;
          params.action = 'keep';
        } else if (value === 'drop') {
          dropOffsetY = 2.4;
          dropVelY = 0;
          velZ += 0.65;
          params.action = 'keep';
        }
      }
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      const dt = Math.min(0.035, Math.max(0.0, elapsedSeconds - prevElapsed));
      prevElapsed = elapsedSeconds;
      if (constraints.animate) simTime += dt;

      // Step damped spring-pendulum physics for hero cocoon
      if (constraints.animate && dt > 0) {
        const restZ = 0.22 + Math.sin(simTime * 0.75) * 0.035;
        const restX = 0.04 + Math.cos(simTime * 0.58) * 0.025;
        const kSpring = 7.5;
        const damp = Math.exp(-dt * 1.45);
        velZ = (velZ + (restZ - swingZ) * kSpring * dt) * damp;
        velX = (velX + (restX - swingX) * kSpring * dt) * damp;
        swingZ = THREE.MathUtils.clamp(swingZ + velZ * dt, -0.75, 0.75);
        swingX = THREE.MathUtils.clamp(swingX + velX * dt, -0.55, 0.55);

        // Vertical drop spring rebound ("重新掉落")
        if (Math.abs(dropOffsetY) > 0.001 || Math.abs(dropVelY) > 0.001) {
          dropVelY = (dropVelY - dropOffsetY * 22.0 * dt) * Math.exp(-dt * 3.2);
          dropOffsetY += dropVelY * dt;
        }
      }

      const multiMode = Number(params.cocoonMode ?? 0) === 1;
      const viewMode = Number(params.view ?? 0);
      const trans = Number(params.translucency ?? 1.2);
      const fh = Number(params.fiberHeight ?? 0.105);
      const fd = Number(params.fiberDensity ?? 1.1);
      const sheen = Number(params.sheenGain ?? 1.15);

      for (let i = 0; i < units.length; i++) {
        const u = units[i];
        u.pivot.visible = i === 0 || multiMode;
        if (!u.pivot.visible) continue;

        if (i === 0) {
          u.pivot.rotation.set(swingX, Math.sin(simTime * 0.35) * 0.16, swingZ);
          u.pivot.position.set(u.basePos.x, u.basePos.y + 2.8 + dropOffsetY, u.basePos.z);
        } else {
          u.pivot.rotation.set(
            Math.cos(simTime * 0.62 + u.phase) * 0.06,
            Math.sin(simTime * 0.40 + u.phase) * 0.25,
            u.baseTiltZ + Math.sin(simTime * 0.78 + u.phase) * 0.07,
          );
        }

        u.mat.uniforms.uTime.value = simTime;
        u.mat.uniforms.uTranslucency.value = trans;
        u.mat.uniforms.uFiberHeight.value = fh;
        u.mat.uniforms.uFiberDensity.value = fd;
        u.mat.uniforms.uSheenGain.value = sheen;
        u.mat.uniforms.uViewMode.value = viewMode;
        u.strandMat.uniforms.uOpacity.value = (viewMode === 0 || viewMode === 4) ? 0.28 : (viewMode === 1 ? 0.14 : 0.0);
        u.anchorMat.uniforms.uOpacity.value = viewMode === 2 ? 0.12 : 0.48;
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
      const vpOx = Math.round(vp.x * dpr);
      const vpOy = Math.round(vp.y * dpr);

      camera.updateMatrixWorld();
      for (const u of units) {
        if (!u.pivot.visible) continue;
        u.mat.uniforms.uCamPos.value.copy(camera.position);
        u.mat.uniforms.uRes.value.set(fullW, fullH);
        u.mat.uniforms.uVpOrigin.value.set(vpOx, vpOy);
      }

      const prevClearColor = renderer.getClearColor(new THREE.Color());
      const prevClearAlpha = renderer.getClearAlpha();

      renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
      renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);
      // Pure pitch-black obsidian void matching #78 final_step_561.png!
      renderer.setClearColor(0x020203, 1.0);
      renderer.clear(true, true, false);
      renderer.render(mainScene, camera);

      renderer.setClearColor(prevClearColor, prevClearAlpha);
    },

    getStats(): RuntimeStats {
      const multi = Number(params.cocoonMode ?? 0) === 1;
      const activeUnits = multi ? units.length : 1;
      return {
        ...stats(1, activeUnits * 3, Math.round(cocoonGeo.getAttribute('position').count / 3) * activeUnits, 0, 0),
        note: '零离屏 RT · 薄壳背面透射 + 14 层同心三维编织微纤维壳 + 460 根立体飞散丝 + 阻尼悬摆物理 · 左键轻推或拖摆蚕茧',
      };
    },

    dispose() {
      pointer.dispose();
      cocoonGeo.dispose();
      flyawayGeo.dispose();
      anchorGeo.dispose();
      for (const u of units) {
        u.mat.dispose();
        u.strandMat.dispose();
        u.anchorMat.dispose();
      }
    },
  };
}
