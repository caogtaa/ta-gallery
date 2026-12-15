import * as THREE from 'three';
import type { GlobalConstraints, RuntimeStats, TechniqueControlDef, TechniqueRuntime, ViewportRect } from '@shared/types/technique';
import { buildSkyVistaScene } from '@shared/scenes/sky-vista';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import fullscreenVertSrc from './core/fullscreen.vert.glsl?raw';
import transmittanceFragSrc from './core/transmittance-lut.frag.glsl?raw';
import multiScatterFragSrc from './core/multiscatter-lut.frag.glsl?raw';
import skyViewFragSrc from './core/skyview-lut.frag.glsl?raw';
import skyQuadVertSrc from './core/sky-quad.vert.glsl?raw';
import skyApplyFragSrc from './core/sky-apply.frag.glsl?raw';
import terrainVertSrc from './core/aerial-terrain.vert.glsl?raw';
import terrainFragSrc from './core/aerial-terrain.frag.glsl?raw';

const LUT_PIP_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform float uExposure;
out vec4 fragColor;
vec3 acesLite(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
void main() {
  float edge = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
  if (edge < 0.025) {
    fragColor = vec4(0.82, 0.88, 0.96, 1.0);
    return;
  }
  vec3 c = texture(uTex, vUv).rgb * uExposure;
  fragColor = vec4(pow(acesLite(c), vec3(1.0 / 2.2)), 1.0);
}
`;

export function createHillaireAtmosphereLutRuntime(): TechniqueRuntime {
  const scene = new THREE.Scene();

  const params: Record<string, number | boolean | string> = {
    multiScatter: true,
    aerialPerspective: true,
    ozoneScale: 1.0,
    mieScale: 1.0,
    showLuts: false,
  };

  let transmittanceRT: THREE.WebGLRenderTarget | null = null;
  let multiScatterRT: THREE.WebGLRenderTarget | null = null;
  let skyViewRT: THREE.WebGLRenderTarget | null = null;
  let lastBakedOzone = -1;
  let lastBakedMie = -1;

  const quadGeo = new THREE.PlaneGeometry(2, 2);
  const orthoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const transMat = createRawGLSL3Material({
    vertexShader: fullscreenVertSrc,
    fragmentShader: transmittanceFragSrc,
    uniforms: { uOzoneScale: { value: 1.0 }, uMieScale: { value: 1.0 } },
    depthTest: false,
    depthWrite: false,
  });
  const transScene = new THREE.Scene();
  transScene.add(new THREE.Mesh(quadGeo, transMat));

  const msMat = createRawGLSL3Material({
    vertexShader: fullscreenVertSrc,
    fragmentShader: multiScatterFragSrc,
    uniforms: {
      uTransmittanceLut: { value: null },
      uOzoneScale: { value: 1.0 },
      uMieScale: { value: 1.0 },
    },
    depthTest: false,
    depthWrite: false,
  });
  const msScene = new THREE.Scene();
  msScene.add(new THREE.Mesh(quadGeo, msMat));

  const skyViewMat = createRawGLSL3Material({
    vertexShader: fullscreenVertSrc,
    fragmentShader: skyViewFragSrc,
    uniforms: {
      uTransmittanceLut: { value: null },
      uMultiScatterLut: { value: null },
      uSunDir: { value: new THREE.Vector3(0.3, 0.2, -0.9).normalize() },
      uOzoneScale: { value: 1.0 },
      uMieScale: { value: 1.0 },
      uMultiScatterWeight: { value: 1.0 },
    },
    depthTest: false,
    depthWrite: false,
  });
  const skyViewScene = new THREE.Scene();
  skyViewScene.add(new THREE.Mesh(quadGeo, skyViewMat));

  const pipMat = createRawGLSL3Material({
    vertexShader: fullscreenVertSrc,
    fragmentShader: LUT_PIP_FRAG,
    uniforms: { uTex: { value: null }, uExposure: { value: 1.0 } },
    depthTest: false,
    depthWrite: false,
  });
  const pipScene = new THREE.Scene();
  pipScene.add(new THREE.Mesh(quadGeo, pipMat));

  const sunDir = new THREE.Vector3(0.3, 0.2, -0.9).normalize();
  const viewProj = new THREE.Matrix4();
  const invViewProj = new THREE.Matrix4();
  const savedVp = new THREE.Vector4();

  const makeTerrainMat = (isLake: number) =>
    createRawGLSL3Material({
      vertexShader: terrainVertSrc,
      fragmentShader: terrainFragSrc,
      uniforms: {
        uTransmittanceLut: { value: null },
        uMultiScatterLut: { value: null },
        uSkyViewLut: { value: null },
        uCameraPos: { value: new THREE.Vector3() },
        uSunDir: { value: sunDir.clone() },
        uOzoneScale: { value: 1.0 },
        uMieScale: { value: 1.0 },
        uMultiScatterWeight: { value: 1.0 },
        uAerialEnabled: { value: 1 },
        uTime: { value: 0 },
        uIsLake: { value: isLake },
      },
    });

  const terrainMat = makeTerrainMat(0);
  const lakeMat = makeTerrainMat(1);
  const vista = buildSkyVistaScene(terrainMat, lakeMat);
  scene.add(vista.group);

  const skyMat = createRawGLSL3Material({
    vertexShader: skyQuadVertSrc,
    fragmentShader: skyApplyFragSrc,
    uniforms: {
      uSkyViewLut: { value: null },
      uTransmittanceLut: { value: null },
      uInvViewProj: { value: new THREE.Matrix4() },
      uCameraPos: { value: new THREE.Vector3() },
      uSunDir: { value: sunDir.clone() },
    },
    depthTest: true,
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth,
  });
  const skyMesh = new THREE.Mesh(quadGeo, skyMat);
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = 10;
  scene.add(skyMesh);

  function ensureLuts(renderer: THREE.WebGLRenderer) {
    if (transmittanceRT && multiScatterRT && skyViewRT) return;
    renderer.extensions.get('EXT_color_buffer_float');
    renderer.extensions.get('OES_texture_float_linear');

    const opts: THREE.RenderTargetOptions = {
      format: THREE.RGBAFormat,
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      generateMipmaps: false,
      depthBuffer: false,
      stencilBuffer: false,
    };
    transmittanceRT = new THREE.WebGLRenderTarget(256, 64, opts);
    multiScatterRT = new THREE.WebGLRenderTarget(32, 32, opts);
    skyViewRT = new THREE.WebGLRenderTarget(192, 108, {
      ...opts,
      wrapS: THREE.RepeatWrapping, // Longitude wraps seamlessly 0..2PI!
    });

    msMat.uniforms.uTransmittanceLut.value = transmittanceRT.texture;
    skyViewMat.uniforms.uTransmittanceLut.value = transmittanceRT.texture;
    skyViewMat.uniforms.uMultiScatterLut.value = multiScatterRT.texture;
    skyMat.uniforms.uSkyViewLut.value = skyViewRT.texture;
    skyMat.uniforms.uTransmittanceLut.value = transmittanceRT.texture;

    for (const m of [terrainMat, lakeMat]) {
      m.uniforms.uTransmittanceLut.value = transmittanceRT.texture;
      m.uniforms.uMultiScatterLut.value = multiScatterRT.texture;
      m.uniforms.uSkyViewLut.value = skyViewRT.texture;
    }
  }

  return {
    id: 'sky-clouds/hillaire-atmosphere-lut',
    auxiliary: [vista.group],

    getControls(): TechniqueControlDef[] {
      return [
        { key: 'multiScatter', label: '启用无限次多散射 LUT (关闭对照单散射)', type: 'boolean', defaultValue: true },
        { key: 'aerialPerspective', label: '启用远山物理空气透视 (Aerial Perspective)', type: 'boolean', defaultValue: true },
        { key: 'ozoneScale', label: '平流层臭氧浓度', type: 'number', min: 0.0, max: 2.2, step: 0.1, defaultValue: 1.0 },
        { key: 'mieScale', label: '气溶胶雾霾浓度 (Mie)', type: 'number', min: 0.2, max: 2.6, step: 0.1, defaultValue: 1.0 },
        { key: 'showLuts', label: '左下角检视三张实时大气 LUT', type: 'boolean', defaultValue: false },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
    },

    update(elapsedSeconds: number, constraints: GlobalConstraints) {
      const nextSun = vista.update(constraints);
      sunDir.copy(nextSun);

      const oz = Number(params.ozoneScale);
      const mie = Number(params.mieScale);
      const msW = params.multiScatter ? 1.0 : 0.0;
      const apOn = params.aerialPerspective ? 1 : 0;

      transMat.uniforms.uOzoneScale.value = oz;
      transMat.uniforms.uMieScale.value = mie;
      msMat.uniforms.uOzoneScale.value = oz;
      msMat.uniforms.uMieScale.value = mie;

      skyViewMat.uniforms.uSunDir.value.copy(sunDir);
      skyViewMat.uniforms.uOzoneScale.value = oz;
      skyViewMat.uniforms.uMieScale.value = mie;
      skyViewMat.uniforms.uMultiScatterWeight.value = msW;

      skyMat.uniforms.uSunDir.value.copy(sunDir);

      for (const m of [terrainMat, lakeMat]) {
        m.uniforms.uSunDir.value.copy(sunDir);
        m.uniforms.uOzoneScale.value = oz;
        m.uniforms.uMieScale.value = mie;
        m.uniforms.uMultiScatterWeight.value = msW;
        m.uniforms.uAerialEnabled.value = apOn;
        m.uniforms.uTime.value = elapsedSeconds;
      }
    },

    prepareFrame(renderer: THREE.WebGLRenderer) {
      ensureLuts(renderer);
      if (!transmittanceRT || !multiScatterRT || !skyViewRT) return;

      const oz = Number(params.ozoneScale);
      const mie = Number(params.mieScale);

      renderer.setScissorTest(false);
      // Pass 1 & 2: Bake Transmittance (256x64) + Multi-Scattering (32x32) ONLY when parameters change!
      if (lastBakedOzone !== oz || lastBakedMie !== mie) {
        renderer.setRenderTarget(transmittanceRT);
        renderer.render(transScene, orthoCam);
        renderer.setRenderTarget(multiScatterRT);
        renderer.render(msScene, orthoCam);
        lastBakedOzone = oz;
        lastBakedMie = mie;
      }

      // Pass 3: Update tiny 192x108 Sky-View LUT every frame (< 0.1 ms, 100x fewer rays than 1080p!)
      renderer.setRenderTarget(skyViewRT);
      renderer.render(skyViewScene, orthoCam);
      renderer.setRenderTarget(null);
    },

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, vp: ViewportRect) {
      terrainMat.uniforms.uCameraPos.value.copy(camera.position);
      lakeMat.uniforms.uCameraPos.value.copy(camera.position);
      skyMat.uniforms.uCameraPos.value.copy(camera.position);

      viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      invViewProj.copy(viewProj).invert();
      skyMat.uniforms.uInvViewProj.value.copy(invViewProj);

      renderer.render(scene, camera);

      if (params.showLuts && transmittanceRT && multiScatterRT && skyViewRT) {
        renderer.getViewport(savedVp);
        const w = Math.max(96, Math.min(156, Math.floor(vp.width * 0.18)));
        const hSky = Math.round(w * (108 / 192));
        const hTrans = Math.round(w * (64 / 256));
        const hMs = Math.round(w * 0.42);
        const px = vp.x + 12;

        // Stack Sky-View, Multi-Scatter, and Transmittance LUTs cleanly at bottom-left
        pipMat.uniforms.uTex.value = skyViewRT.texture;
        pipMat.uniforms.uExposure.value = 1.0;
        renderer.setViewport(px, vp.y + 12, w, hSky);
        renderer.render(pipScene, orthoCam);

        pipMat.uniforms.uTex.value = transmittanceRT.texture;
        pipMat.uniforms.uExposure.value = 1.6;
        renderer.setViewport(px, vp.y + 16 + hSky, w, hTrans);
        renderer.render(pipScene, orthoCam);

        pipMat.uniforms.uTex.value = multiScatterRT.texture;
        pipMat.uniforms.uExposure.value = 8.0;
        renderer.setViewport(px, vp.y + 20 + hSky + hTrans, hMs, hMs);
        renderer.render(pipScene, orthoCam);

        renderer.setViewport(savedVp);
      }
    },

    getStats(): RuntimeStats {
      // Total LUT memory: (256*64 + 32*32 + 192*108) * 8 bytes ≈ 0.30 MB!
      return {
        passes: 2, // 1 tiny 192x108 SkyView LUT pass/frame + main render pass (Trans/MS cached!)
        drawCalls: 5 + (params.showLuts ? 3 : 0),
        triangles: 28600,
        activeRtCount: 3,
        estimatedRtBandwidthMb: 0.3,
        shadowMapRes: null,
        note: params.multiScatter
          ? 'Hillaire 2020 三级微型 LUT (0.3 MB) · 屏幕天空 O(1) 单次采样 + 远山多散射空气透视'
          : '对照组：关闭多散射 LUT（观察日落地平线与远山阴影明显变暗失光）',
      };
    },

    dispose() {
      transmittanceRT?.dispose();
      multiScatterRT?.dispose();
      skyViewRT?.dispose();
      quadGeo.dispose();
      transMat.dispose();
      msMat.dispose();
      skyViewMat.dispose();
      pipMat.dispose();
      skyMat.dispose();
      terrainMat.dispose();
      lakeMat.dispose();
      vista.dispose();
    },
  };
}
