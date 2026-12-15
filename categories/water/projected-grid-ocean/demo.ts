import * as THREE from 'three';
import type { GlobalConstraints, RuntimeStats, TechniqueControlDef, TechniqueRuntime, ViewportRect } from '@shared/types/technique';
import {
  createSeamlessFoamCausticsTexture,
  createSeamlessWaveNormalTexture,
  getSunDirectionFromConstraints,
} from '@shared/scenes/water-cove';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import overlayVertSrc from './core/overlay-update.vert.glsl?raw';
import overlayFragSrc from './core/overlay-update.frag.glsl?raw';
import oceanVertSrc from './core/projected-grid.vert.glsl?raw';
import oceanFragSrc from './core/projected-grid.frag.glsl?raw';

const OVERLAY_HALF_EXTENT = 24.0;
const HULL_HALF_LENGTH = 3.2;
const HULL_HALF_BEAM = 1.48;

/** Build an open-deck recessed research boat whose interior teak deck sits BELOW Y = 0 (-0.72 m)
 *  so Ceto's Wave Overlay Clip Mask is immediately visible (toggling it OFF visibly floods the boat!). */
function createOpenHullResearchBoat(disposables: Array<{ dispose: () => void }>): THREE.Group {
  const boat = new THREE.Group();

  const hullMat = new THREE.MeshStandardMaterial({ color: '#f1f5f9', roughness: 0.42, metalness: 0.12 });
  const trimMat = new THREE.MeshStandardMaterial({ color: '#1e3a5f', roughness: 0.48, metalness: 0.22 });
  const teakMat = new THREE.MeshStandardMaterial({ color: '#9a6838', roughness: 0.78, metalness: 0.04 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: '#e11d48', roughness: 0.36, metalness: 0.15 });
  const brassMat = new THREE.MeshStandardMaterial({ color: '#f59e0b', roughness: 0.28, metalness: 0.75 });
  disposables.push(hullMat, trimMat, teakMat, stripeMat, brassMat);

  // Build curved elliptical hull shell walls + recessed teak deck at Y = -0.68
  const wallSegs = 32;
  const deckPts: THREE.Vector2[] = [];
  for (let i = 0; i < wallSegs; i++) {
    const a = (i / wallSegs) * Math.PI * 2;
    const lx = Math.cos(a) * HULL_HALF_LENGTH;
    const tBow = THREE.MathUtils.smoothstep(lx, -0.15 * HULL_HALF_LENGTH, HULL_HALF_LENGTH);
    const taper = THREE.MathUtils.lerp(0.92, 0.14, tBow);
    const lz = Math.sin(a) * HULL_HALF_BEAM * taper;
    deckPts.push(new THREE.Vector2(lx, lz));
  }

  // Outer gunwale ring extruded from Y = -0.82 to Y = +0.58 (hollow inside!)
  const wallHeight = 1.42;
  const wallGeo = new THREE.BufferGeometry();
  const pos: number[] = [];
  const norm: number[] = [];
  const idx: number[] = [];
  const innerScale = 0.86;
  const yBot = -0.82;
  const yTop = yBot + wallHeight;

  for (let i = 0; i < wallSegs; i++) {
    const p = deckPts[i];
    const q = deckPts[(i + 1) % wallSegs];
    const outX = p.x;
    const outZ = p.y;
    const inX = p.x * innerScale;
    const inZ = p.y * innerScale;
    const outNx = outX / HULL_HALF_LENGTH;
    const outNz = outZ / HULL_HALF_BEAM;
    const len = Math.hypot(outNx, outNz) || 1;
    const nx = outNx / len;
    const nz = outNz / len;

    // 0: outer bot, 1: outer top, 2: inner top, 3: inner bot
    pos.push(outX, yBot, outZ, outX, yTop, outZ, inX, yTop, inZ, inX, yBot, inZ);
    norm.push(nx, 0, nz, nx, 0.35, nz, -nx, 0.35, -nz, -nx, 0, -nz);

    const base = i * 4;
    const next = ((i + 1) % wallSegs) * 4;
    // Outer face
    idx.push(base + 0, base + 1, next + 1, base + 0, next + 1, next + 0);
    // Top gunwale rim
    idx.push(base + 1, base + 2, next + 2, base + 1, next + 2, next + 1);
    // Inner face (visible inside dry recessed cabin!)
    idx.push(base + 2, base + 3, next + 3, base + 2, next + 3, next + 2);
    void q;
  }
  wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  wallGeo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  wallGeo.setIndex(idx);
  wallGeo.computeVertexNormals();
  disposables.push(wallGeo);

  const hullMesh = new THREE.Mesh(wallGeo, hullMat);
  boat.add(hullMesh);

  // Recessed dry teak floor BELOW sea level (Y = -0.68)!
  const floorShape = new THREE.Shape(deckPts.map((p) => new THREE.Vector2(p.x * innerScale, -p.y * innerScale)));
  const floorGeo = new THREE.ShapeGeometry(floorShape);
  floorGeo.rotateX(-Math.PI * 0.5);
  disposables.push(floorGeo);
  const floorMesh = new THREE.Mesh(floorGeo, teakMat);
  floorMesh.position.y = -0.66;
  boat.add(floorMesh);

  // Interior dry deck benches & helm console (dramatic visual proof of dry interior!)
  const benchGeo = new THREE.BoxGeometry(0.45, 0.32, 1.45);
  const consoleGeo = new THREE.BoxGeometry(0.75, 0.85, 0.85);
  const beaconGeo = new THREE.CylinderGeometry(0.08, 0.08, 0.95, 10);
  const lampGeo = new THREE.SphereGeometry(0.16, 12, 10);
  disposables.push(benchGeo, consoleGeo, beaconGeo, lampGeo);

  const benchA = new THREE.Mesh(benchGeo, trimMat);
  benchA.position.set(-1.35, -0.48, 0);
  const benchB = new THREE.Mesh(benchGeo, trimMat);
  benchB.position.set(0.85, -0.48, 0);
  const helm = new THREE.Mesh(consoleGeo, stripeMat);
  helm.position.set(-0.25, -0.22, 0);
  const mast = new THREE.Mesh(beaconGeo, brassMat);
  mast.position.set(-0.25, 0.62, 0);
  const lamp = new THREE.Mesh(lampGeo, brassMat);
  lamp.position.set(-0.25, 1.12, 0);
  boat.add(benchA, benchB, helm, mast, lamp);

  return boat;
}

/** Build a sleek patrolling cutter that circles the mid-ground leaving dynamic Kelvin V-wake foam */
function createPatrolCutter(disposables: Array<{ dispose: () => void }>): THREE.Group {
  const cutter = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.38, metalness: 0.18 });
  const accentMat = new THREE.MeshStandardMaterial({ color: '#f97316', roughness: 0.35, metalness: 0.15 });
  const glassMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.12, metalness: 0.85 });
  disposables.push(bodyMat, accentMat, glassMat);

  const hullGeo = new THREE.ConeGeometry(0.72, 2.9, 6);
  hullGeo.rotateZ(-Math.PI * 0.5);
  hullGeo.scale(1.0, 0.55, 1.0);
  const cabinGeo = new THREE.BoxGeometry(1.1, 0.52, 0.72);
  const visorGeo = new THREE.BoxGeometry(0.45, 0.28, 0.76);
  disposables.push(hullGeo, cabinGeo, visorGeo);

  const hull = new THREE.Mesh(hullGeo, bodyMat);
  hull.position.set(0.2, 0.12, 0);
  const cabin = new THREE.Mesh(cabinGeo, accentMat);
  cabin.position.set(-0.35, 0.45, 0);
  const visor = new THREE.Mesh(visorGeo, glassMat);
  visor.position.set(-0.02, 0.52, 0);
  cutter.add(hull, cabin, visor);
  return cutter;
}

/** Open-ocean golden coastal sky dome matching Bruneton's horizon scattering */
function createOpenOceanSky(disposables: Array<{ dispose: () => void }>): {
  mesh: THREE.Mesh;
  uniforms: { uSunDir: { value: THREE.Vector3 } };
} {
  const uniforms = {
    uSunDir: { value: new THREE.Vector3(-0.35, 0.24, -0.9).normalize() },
  };
  const geo = new THREE.SphereGeometry(205, 36, 20);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uSunDir;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 horizon = vec3(0.68, 0.78, 0.88);
        vec3 zenith  = vec3(0.04, 0.15, 0.44);
        vec3 warmGlow = vec3(1.0, 0.56, 0.24);
        vec3 col = mix(horizon, zenith, pow(h, 0.55));
        float sunAmt = max(dot(d, normalize(uSunDir)), 0.0);
        col += warmGlow * pow(sunAmt, 8.0) * 0.55;
        col += vec3(1.0, 0.94, 0.78) * smoothstep(0.997, 0.9995, sunAmt) * 4.5;
        // Filmic ACES-lite match with ocean horizon
        col = (col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14);
        gl_FragColor = vec4(pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
      }
    `,
  });
  disposables.push(geo, mat);
  return { mesh: new THREE.Mesh(geo, mat), uniforms };
}

export function createProjectedGridOceanRuntime(): TechniqueRuntime {
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog('#b6c8d8', 38, 135);
  const disposables: Array<{ dispose: () => void }> = [];
  const wireframeTargets: THREE.Material[] = [];

  const waveNormalTex = createSeamlessWaveNormalTexture(256);
  const foamCausticsTex = createSeamlessFoamCausticsTexture(256);
  disposables.push(waveNormalTex, foamCausticsTex);

  const sky = createOpenOceanSky(disposables);
  scene.add(sky.mesh);

  const hemi = new THREE.HemisphereLight('#d8ecff', '#1b3554', 0.95);
  const keyLight = new THREE.DirectionalLight('#ffe8c2', 2.2);
  const fillLight = new THREE.DirectionalLight('#60a5fa', 0.45);
  fillLight.position.set(18, 12, 16);
  scene.add(hemi, keyLight, fillLight);

  // Foreground recessed open-hull research boat (showcases Ceto Clip Overlay!)
  const researchBoat = createOpenHullResearchBoat(disposables);
  const hullBaseX = -1.6;
  const hullBaseZ = 3.2;
  const hullYaw = 0.42;
  researchBoat.position.set(hullBaseX, 0.0, hullBaseZ);
  researchBoat.rotation.y = hullYaw;
  scene.add(researchBoat);

  // Circling patrol cutter (showcases Dynamic Wake Foam & Height Overlay!)
  const cutter = createPatrolCutter(disposables);
  scene.add(cutter);

  // Distant craggy volcanic sea stacks & lighthouse marker grounded firmly in the sea
  const rockMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.92, metalness: 0.04 });
  const beaconMat = new THREE.MeshStandardMaterial({
    color: '#fbbf24',
    emissive: '#f59e0b',
    emissiveIntensity: 1.1,
    roughness: 0.3,
  });
  const stackGeo = new THREE.DodecahedronGeometry(6.4, 1);
  const stackGeo2 = new THREE.DodecahedronGeometry(8.8, 1);
  const buoyGeo = new THREE.CylinderGeometry(0.45, 0.65, 2.2, 12);
  disposables.push(rockMat, beaconMat, stackGeo, stackGeo2, buoyGeo);

  const stackA = new THREE.Mesh(stackGeo, rockMat);
  stackA.scale.set(1.55, 0.58, 1.1);
  stackA.position.set(-34, -0.4, -64);
  const stackB = new THREE.Mesh(stackGeo2, rockMat);
  stackB.scale.set(1.65, 0.52, 1.2);
  stackB.position.set(42, -0.5, -86);
  const navBuoy = new THREE.Mesh(buoyGeo, beaconMat);
  navBuoy.position.set(11.5, 0.6, -18.0);
  scene.add(stackA, stackB, navBuoy);

  // Ping-Pong 256x256 RGBA8 Wave Overlay Buffer (R: damp, G: foam trail, B: dry-hull clip, A: wake height)
  const overlayOpts: THREE.RenderTargetOptions = {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: false,
    stencilBuffer: false,
  };
  let overlayRead = new THREE.WebGLRenderTarget(256, 256, overlayOpts);
  let overlayWrite = new THREE.WebGLRenderTarget(256, 256, overlayOpts);
  let overlayInitialized = false;

  const overlayQuadScene = new THREE.Scene();
  const overlayCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const overlayQuadGeo = new THREE.PlaneGeometry(2, 2);
  const overlayMat = createRawGLSL3Material({
    vertexShader: overlayVertSrc,
    fragmentShader: overlayFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uPrevOverlay: { value: overlayRead.texture },
      uOverlayExtent: { value: new THREE.Vector2(OVERLAY_HALF_EXTENT, OVERLAY_HALF_EXTENT) },
      uHullPose: { value: new THREE.Vector4(hullBaseX, hullBaseZ, Math.cos(hullYaw), -Math.sin(hullYaw)) },
      uHullHalfSize: { value: new THREE.Vector2(HULL_HALF_LENGTH, HULL_HALF_BEAM) },
      uCutterPose: { value: new THREE.Vector4(6.0, -3.0, 1.0, 0.0) },
      uDt: { value: 1 / 60 },
    },
  });
  overlayQuadScene.add(new THREE.Mesh(overlayQuadGeo, overlayMat));
  disposables.push(overlayQuadGeo, overlayMat);

  // Screen-Space Projected Grid Ocean Mesh (128x96 NDC grid projected to 195m horizon!)
  const gridGeo = new THREE.PlaneGeometry(2, 2, 128, 96);
  const invViewProj = new THREE.Matrix4();
  const vpMatrix = new THREE.Matrix4();
  const camFwd = new THREE.Vector3();
  const horizonPt = new THREE.Vector3();

  const oceanMat = createRawGLSL3Material({
    vertexShader: oceanVertSrc,
    fragmentShader: oceanFragSrc,
    side: THREE.FrontSide,
    depthWrite: true,
    depthTest: true,
    uniforms: {
      uInvViewProj: { value: invViewProj },
      uCameraPos: { value: new THREE.Vector3() },
      uNdcYBounds: { value: new THREE.Vector2(-1.08, 0.25) },
      uOverlayExtent: { value: new THREE.Vector2(OVERLAY_HALF_EXTENT, OVERLAY_HALF_EXTENT) },
      uOverlayTex: { value: overlayRead.texture },
      uNormalMap: { value: waveNormalTex },
      uFoamMap: { value: foamCausticsTex },
      uSunDir: { value: new THREE.Vector3(-0.35, 0.24, -0.9).normalize() },
      uTime: { value: 0 },
      uWaveAmp: { value: 0.92 },
      uWindRoughness: { value: 0.88 },
      uEnableBrunetonBrdf: { value: 1 },
      uEnableOverlayClip: { value: 1 },
      uDebugView: { value: 0 },
    },
  });
  const oceanMesh = new THREE.Mesh(gridGeo, oceanMat);
  oceanMesh.frustumCulled = false; // Projected dynamically in vertex shader from camera frustum!
  scene.add(oceanMesh);
  disposables.push(gridGeo, oceanMat);
  wireframeTargets.push(oceanMat);

  const params: Record<string, number | boolean | string> = {
    enableBrunetonBrdf: true,
    enableOverlayClip: true,
    windRoughness: 0.88,
    waveAmp: 0.92,
    debugView: 'shaded',
  };

  let lastElapsed = 0;

  return {
    id: 'water/projected-grid-ocean',
    auxiliary: [sky.mesh, researchBoat, cutter, stackA, stackB, navBuoy],

    getControls(): TechniqueControlDef[] {
      return [
        { key: 'enableBrunetonBrdf', label: 'Bruneton 斜率方差抗闪烁 BRDF', type: 'boolean', defaultValue: true },
        { key: 'enableOverlayClip', label: 'Ceto Wave Overlay (干仓裁剪 + 尾迹)', type: 'boolean', defaultValue: true },
        { key: 'windRoughness', label: '海面风浪粗糙度 (Slope Variance)', type: 'number', min: 0.2, max: 1.5, step: 0.05, defaultValue: 0.88 },
        { key: 'waveAmp', label: '多频段海浪振幅', type: 'number', min: 0.2, max: 1.5, step: 0.05, defaultValue: 0.92 },
        {
          key: 'debugView',
          label: '诊断视图',
          type: 'select',
          options: [
            { label: '最终渲染 (Shaded Ocean)', value: 'shaded' },
            { label: 'Wave Overlay 缓冲 (R压浪 G尾迹 B干仓裁剪)', value: 'overlay' },
            { label: 'Bruneton 斜率方差热力图 (Slope Variance)', value: 'variance' },
          ],
          defaultValue: 'shaded',
        },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      const dt = Math.min(0.05, Math.max(0.001, elapsedSeconds - lastElapsed));
      lastElapsed = elapsedSeconds;
      overlayMat.uniforms.uDt.value = constraints.animate ? dt : 0.016;

      // Bias sun elevation slightly lower when default so the horizon sun glitter path shines dramatically
      const sunDir = getSunDirectionFromConstraints(constraints);
      keyLight.position.copy(sunDir).multiplyScalar(60);
      sky.uniforms.uSunDir.value.copy(sunDir);
      oceanMat.uniforms.uSunDir.value.copy(sunDir);

      // Gentle buoyant heave/pitch on open-hull boat
      researchBoat.position.y = Math.sin(elapsedSeconds * 1.45) * 0.08;
      researchBoat.rotation.z = Math.sin(elapsedSeconds * 1.15) * 0.03;
      researchBoat.rotation.x = Math.cos(elapsedSeconds * 0.95) * 0.025;

      // Patrol cutter sweeps a figure-oval across mid-ground carving a persistent wake into Overlay RT
      const a = elapsedSeconds * 0.46 + 0.65;
      const cx = Math.cos(a) * 10.5 + 1.8;
      const cz = Math.sin(a) * 6.8 - 5.2;
      const vx = -Math.sin(a) * 10.5;
      const vz = Math.cos(a) * 6.8;
      const vLen = Math.hypot(vx, vz) || 1;
      const dx = vx / vLen;
      const dz = vz / vLen;
      cutter.position.set(cx, 0.04 + Math.sin(elapsedSeconds * 2.4) * 0.06, cz);
      cutter.rotation.y = Math.atan2(-dz, dx);
      overlayMat.uniforms.uCutterPose.value.set(cx, cz, dx, dz);

      oceanMat.uniforms.uTime.value = elapsedSeconds;
      oceanMat.uniforms.uWaveAmp.value = Number(params.waveAmp);
      oceanMat.uniforms.uWindRoughness.value = Number(params.windRoughness);
      oceanMat.uniforms.uEnableBrunetonBrdf.value = params.enableBrunetonBrdf ? 1 : 0;
      oceanMat.uniforms.uEnableOverlayClip.value = params.enableOverlayClip ? 1 : 0;
      oceanMat.uniforms.uDebugView.value =
        params.debugView === 'overlay' ? 1 : params.debugView === 'variance' ? 2 : 0;

      for (const mat of wireframeTargets) {
        if ('wireframe' in mat) {
          (mat as THREE.MeshStandardMaterial).wireframe = constraints.showWireframe;
        }
      }
    },

    prepareFrame(renderer: THREE.WebGLRenderer) {
      // Clear initial overlay targets on first frame so wake starts clean
      if (!overlayInitialized) {
        overlayInitialized = true;
        renderer.setRenderTarget(overlayRead);
        renderer.setClearColor(new THREE.Color(0x000000), 0.5);
        renderer.clear(true, false, false);
        renderer.setRenderTarget(overlayWrite);
        renderer.clear(true, false, false);
        renderer.setClearColor(new THREE.Color('#131722'), 1.0);
        // Warm-start 28 smooth steps along the cutter's actual trail so the Kelvin V-wake is a silky continuous ribbon
        const warmDt = 0.045;
        overlayMat.uniforms.uDt.value = warmDt;
        for (let k = 28; k >= 1; k--) {
          const tPrev = Math.max(0, lastElapsed - k * warmDt);
          const ap = tPrev * 0.46 + 0.65;
          const px = Math.cos(ap) * 10.5 + 1.8;
          const pz = Math.sin(ap) * 6.8 - 5.2;
          const pvx = -Math.sin(ap) * 10.5;
          const pvz = Math.cos(ap) * 6.8;
          const pLen = Math.hypot(pvx, pvz) || 1;
          overlayMat.uniforms.uCutterPose.value.set(px, pz, pvx / pLen, pvz / pLen);
          overlayMat.uniforms.uPrevOverlay.value = overlayRead.texture;
          renderer.setRenderTarget(overlayWrite);
          renderer.render(overlayQuadScene, overlayCam);
          const tmp = overlayRead;
          overlayRead = overlayWrite;
          overlayWrite = tmp;
        }
        renderer.setRenderTarget(null);
      }

      // Single lightweight 256x256 Wave Overlay update pass (Ceto OverlayManager)
      overlayMat.uniforms.uPrevOverlay.value = overlayRead.texture;
      renderer.setScissorTest(false);
      renderer.setRenderTarget(overlayWrite);
      renderer.render(overlayQuadScene, overlayCam);
      renderer.setRenderTarget(null);

      const tmp = overlayRead;
      overlayRead = overlayWrite;
      overlayWrite = tmp;
      oceanMat.uniforms.uOverlayTex.value = overlayRead.texture;
    },

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, _vp: ViewportRect) {
      camera.updateMatrixWorld();
      vpMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      invViewProj.copy(vpMatrix).invert();

      // Project horizon point in front of camera to tighten grid NDC Y range strictly below the skyline
      camera.getWorldDirection(camFwd);
      const horizLen = Math.hypot(camFwd.x, camFwd.z);
      let ndcYMax = 1.08;
      if (horizLen > 0.05) {
        horizonPt.set(
          camera.position.x + (camFwd.x / horizLen) * 195.0,
          0.0,
          camera.position.z + (camFwd.z / horizLen) * 195.0
        );
        horizonPt.project(camera);
        ndcYMax = THREE.MathUtils.clamp(horizonPt.y + 0.08, -0.85, 1.08);
      }
      oceanMat.uniforms.uNdcYBounds.value.set(-1.52, ndcYMax);
      oceanMat.uniforms.uCameraPos.value.copy(camera.position);

      renderer.render(scene, camera);
    },

    getStats(): RuntimeStats {
      const bwMb = (256 * 256 * 4 * 2) / (1024 * 1024);
      const brdfTag = params.enableBrunetonBrdf ? 'Bruneton 斜率方差 BRDF' : '点采样高光对照（远海易闪）';
      const clipTag = params.enableOverlayClip ? '干仓 Clip + 尾迹开启' : '关闭裁剪（船舱进水对照）';
      return {
        passes: 2,
        drawCalls: 14,
        triangles: 28500,
        activeRtCount: 2,
        estimatedRtBandwidthMb: Number(bwMb.toFixed(2)),
        shadowMapRes: null,
        note: `Projected Grid (195m) · ${brdfTag} · ${clipTag}`,
      };
    },

    dispose() {
      overlayRead.dispose();
      overlayWrite.dispose();
      for (const d of disposables) d.dispose();
    },
  };
}
