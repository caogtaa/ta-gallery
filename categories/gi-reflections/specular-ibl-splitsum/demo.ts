import * as THREE from 'three';
import type { GlobalConstraints, RuntimeStats, TechniqueControlDef, TechniqueRuntime, ViewportRect } from '@shared/types/technique';
import {
  bakeGalleryEnvironmentCube,
  buildGiGalleryScene,
  computeGallerySH9Coefficients,
  GI_PROBE_POS,
  GI_ROOM_MAX,
  GI_ROOM_MIN,
} from '@shared/scenes/gi-gallery';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import fullscreenVertSrc from './core/fullscreen.vert.glsl?raw';
import brdfLutFragSrc from './core/brdf-lut.frag.glsl?raw';
import prefilterFragSrc from './core/prefilter-env.frag.glsl?raw';
import vertSrc from './core/splitsum-ibl.vert.glsl?raw';
import fragSrc from './core/splitsum-ibl.frag.glsl?raw';

const PREFILTER_BASE_SIZE = 64;
const PREFILTER_MIP_COUNT = 7; // 64 -> 32 -> 16 -> 8 -> 4 -> 2 -> 1 (WebGL2 complete mip chain)
const PREFILTER_MAX_MIP = 5.0; // Map roughness [0..1] onto mip levels [0..5] (mip 6 = ultra-diffuse cap)

const PIP_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uBrdfLut;
out vec4 fragColor;
void main() {
  // Subtle crisp border framing the 2D Karis BRDF LUT (X = NoV, Y = Roughness, R = scale, G = bias)
  float edge = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
  if (edge < 0.025) {
    fragColor = vec4(0.85, 0.90, 0.96, 1.0);
    return;
  }
  vec2 rg = texture(uBrdfLut, vUv).rg;
  fragColor = vec4(pow(clamp(vec3(rg.r, rg.g, 0.08), 0.0, 1.0), vec3(1.0 / 2.2)), 1.0);
}
`;

export function createSpecularIblSplitsumRuntime(): TechniqueRuntime {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0c1018');

  const params: Record<string, number | boolean | string> = {
    multiScatter: true,
    iblIntensity: 1.05,
    debugMode: '0',
    showBrdfLut: false,
  };

  let rawCubeRT: THREE.WebGLCubeRenderTarget | null = null;
  let prefilteredCubeRT: THREE.WebGLCubeRenderTarget | null = null;
  let brdfLutRT: THREE.WebGLRenderTarget | null = null;
  let lastBakedAz = 9999;
  let lastBakedEl = 9999;

  // Fullscreen quad helpers for startup BRDF LUT & GGX prefilter baking
  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const brdfLutMat = createRawGLSL3Material({
    vertexShader: fullscreenVertSrc,
    fragmentShader: brdfLutFragSrc,
    depthTest: false,
    depthWrite: false,
  });
  const brdfLutScene = new THREE.Scene();
  brdfLutScene.add(new THREE.Mesh(quadGeo, brdfLutMat));

  const prefilterMat = createRawGLSL3Material({
    vertexShader: fullscreenVertSrc,
    fragmentShader: prefilterFragSrc,
    uniforms: {
      uSrcEnvCube: { value: null },
      uFaceIndex: { value: 0 },
      uRoughness: { value: 0.0 },
      uSrcResolution: { value: 128.0 },
    },
    depthTest: false,
    depthWrite: false,
  });
  const prefilterScene = new THREE.Scene();
  prefilterScene.add(new THREE.Mesh(quadGeo, prefilterMat));

  // Optional corner PIP to inspect the runtime-integrated Karis BRDF LUT
  const pipMat = createRawGLSL3Material({
    vertexShader: fullscreenVertSrc,
    fragmentShader: PIP_FRAG,
    uniforms: { uBrdfLut: { value: null } },
    depthTest: false,
    depthWrite: false,
  });
  const pipScene = new THREE.Scene();
  pipScene.add(new THREE.Mesh(quadGeo, pipMat));

  const initSH = () => Array.from({ length: 9 }, () => new THREE.Vector3());
  const shLeft = initSH();
  const shRight = initSH();

  const materials: THREE.RawShaderMaterial[] = [];

  const gallery = buildGiGalleryScene(({ baseColor, roughness, metalness, emissive, isFloor }) => {
    const mat = createRawGLSL3Material({
      vertexShader: vertSrc,
      fragmentShader: fragSrc,
      uniforms: {
        uPrefilteredEnv: { value: null },
        uBrdfLut: { value: null },
        uFloorTex: { value: null },
        uCameraPos: { value: new THREE.Vector3() },
        uLightDir: { value: new THREE.Vector3(0.5, 0.7, 0.5).normalize() },
        uBaseColor: { value: baseColor.clone() },
        uEmissive: { value: emissive.clone() },
        uRoughness: { value: roughness },
        uMetalness: { value: metalness },
        uIsFloor: { value: isFloor ? 1 : 0 },
        uProbePos: { value: GI_PROBE_POS.clone() },
        uBoxMin: { value: GI_ROOM_MIN.clone() },
        uBoxMax: { value: GI_ROOM_MAX.clone() },
        uMaxPrefilterMip: { value: PREFILTER_MAX_MIP },
        uSHLeft: { value: shLeft },
        uSHRight: { value: shRight },
        uIblIntensity: { value: 1.05 },
        uMultiScatter: { value: 1 },
        uDebugMode: { value: 0 },
      },
    });
    materials.push(mat);
    return mat;
  });

  for (const m of materials) {
    m.uniforms.uFloorTex.value = gallery.floorTileTex;
  }
  scene.add(gallery.group);

  const probeLeftPos = new THREE.Vector3(-4.2, 2.2, -0.5);
  const probeRightPos = new THREE.Vector3(4.2, 2.2, -0.5);
  const latestLightDir = new THREE.Vector3(0.5, 0.7, 0.5).normalize();

  function bakeBrdfLutOnce(renderer: THREE.WebGLRenderer) {
    if (brdfLutRT) return;
    renderer.extensions.get('EXT_color_buffer_float');
    renderer.extensions.get('OES_texture_float_linear');

    brdfLutRT = new THREE.WebGLRenderTarget(128, 128, {
      format: THREE.RGBAFormat,
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      generateMipmaps: false,
      depthBuffer: false,
      stencilBuffer: false,
    });

    renderer.setScissorTest(false);
    renderer.setRenderTarget(brdfLutRT);
    renderer.render(brdfLutScene, orthoCam);
    renderer.setRenderTarget(null);

    pipMat.uniforms.uBrdfLut.value = brdfLutRT.texture;
    for (const m of materials) {
      m.uniforms.uBrdfLut.value = brdfLutRT.texture;
    }
  }

  function bakePrefilteredEnvCube(renderer: THREE.WebGLRenderer, lightDir: THREE.Vector3) {
    rawCubeRT?.dispose();
    prefilteredCubeRT?.dispose();

    rawCubeRT = bakeGalleryEnvironmentCube(renderer, lightDir, 128);

    prefilteredCubeRT = new THREE.WebGLCubeRenderTarget(PREFILTER_BASE_SIZE, {
      generateMipmaps: false,
      minFilter: THREE.LinearMipmapLinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.HalfFloatType,
      depthBuffer: false,
      stencilBuffer: false,
    });
    // Allocate complete mipmap chain (64..1) so Three.js creates per-face per-mip FBOs cleanly in WebGL2
    prefilteredCubeRT.texture.mipmaps = Array.from({ length: PREFILTER_MIP_COUNT }, () => ({} as never));

    prefilterMat.uniforms.uSrcEnvCube.value = rawCubeRT.texture;
    prefilterMat.uniforms.uSrcResolution.value = 128.0;

    renderer.setScissorTest(false);
    for (let mip = 0; mip < PREFILTER_MIP_COUNT; mip++) {
      const roughness = Math.min(mip / PREFILTER_MAX_MIP, 1.0);
      prefilterMat.uniforms.uRoughness.value = roughness;
      for (let face = 0; face < 6; face++) {
        prefilterMat.uniforms.uFaceIndex.value = face;
        renderer.setRenderTarget(prefilteredCubeRT, face, mip);
        renderer.render(prefilterScene, orthoCam);
      }
    }
    renderer.setRenderTarget(null);

    for (const m of materials) {
      m.uniforms.uPrefilteredEnv.value = prefilteredCubeRT.texture;
    }
  }

  return {
    id: 'gi-reflections/specular-ibl-splitsum',
    auxiliary: gallery.auxiliary,

    getControls(): TechniqueControlDef[] {
      return [
        { key: 'multiScatter', label: '启用 Fdez-Agüera 多散射能量补偿 (关闭对照单散射)', type: 'boolean', defaultValue: true },
        {
          key: 'debugMode',
          label: '视图诊断',
          type: 'select',
          options: [
            { label: '完整 PBR Split-Sum IBL', value: '0' },
            { label: '仅镜面 Specular IBL 贡献', value: '1' },
            { label: '多散射能量补偿增量 (MS - SS ×3.5)', value: '2' },
          ],
          defaultValue: '0',
        },
        { key: 'iblIntensity', label: 'IBL 环境光强度', type: 'number', min: 0.3, max: 2.0, step: 0.05, defaultValue: 1.05 },
        { key: 'showBrdfLut', label: '左下角叠加实时积分 BRDF LUT', type: 'boolean', defaultValue: false },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      const { lightDir, orbPos, orbColor } = gallery.updateDynamicObjects(elapsedSeconds, constraints);
      latestLightDir.copy(lightDir);

      const leftCoeffs = computeGallerySH9Coefficients(probeLeftPos, lightDir, orbPos, orbColor, true);
      const rightCoeffs = computeGallerySH9Coefficients(probeRightPos, lightDir, orbPos, orbColor, true);
      for (let i = 0; i < 9; i++) {
        shLeft[i].copy(leftCoeffs[i]);
        shRight[i].copy(rightCoeffs[i]);
      }

      const ms = params.multiScatter ? 1 : 0;
      const dbg = Number(params.debugMode);
      const intensity = Number(params.iblIntensity);
      for (const m of materials) {
        m.uniforms.uLightDir.value.copy(lightDir);
        m.uniforms.uMultiScatter.value = ms;
        m.uniforms.uDebugMode.value = dbg;
        m.uniforms.uIblIntensity.value = intensity;
      }
    },

    prepareFrame(renderer: THREE.WebGLRenderer, constraints: GlobalConstraints) {
      bakeBrdfLutOnce(renderer);
      if (!prefilteredCubeRT || lastBakedAz !== constraints.lightAzimuthDeg || lastBakedEl !== constraints.lightElevationDeg) {
        bakePrefilteredEnvCube(renderer, latestLightDir);
        lastBakedAz = constraints.lightAzimuthDeg;
        lastBakedEl = constraints.lightElevationDeg;
      }
    },

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, vp: ViewportRect) {
      for (const m of materials) {
        m.uniforms.uCameraPos.value.copy(camera.position);
      }
      renderer.render(scene, camera);

      if (params.showBrdfLut && brdfLutRT) {
        const savedVp = new THREE.Vector4();
        renderer.getViewport(savedVp);
        const pipSize = Math.max(72, Math.min(132, Math.floor(Math.min(vp.width, vp.height) * 0.24)));
        const px = vp.x + 14;
        const py = vp.y + 14;
        renderer.setViewport(px, py, pipSize, pipSize);
        renderer.render(pipScene, orthoCam);
        renderer.setViewport(savedVp);
      }
    },

    getStats(): RuntimeStats {
      return {
        passes: 1,
        drawCalls: gallery.objects.length + (params.showBrdfLut ? 1 : 0),
        triangles: 14800,
        activeRtCount: 0,
        estimatedRtBandwidthMb: 0,
        shadowMapRes: null,
        note: params.multiScatter
          ? 'GGX 预过滤 Mip + 128² BRDF LUT + Fdez-Agüera 多散射能量补偿'
          : '对照模式：Karis 单散射 Split-Sum（观察右侧高粗糙金球明显发暗失能）',
      };
    },

    dispose() {
      rawCubeRT?.dispose();
      prefilteredCubeRT?.dispose();
      brdfLutRT?.dispose();
      quadGeo.dispose();
      brdfLutMat.dispose();
      prefilterMat.dispose();
      pipMat.dispose();
      gallery.dispose();
    },
  };
}
