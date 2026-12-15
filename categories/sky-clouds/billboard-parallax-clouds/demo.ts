import * as THREE from 'three';
import type { GlobalConstraints, RuntimeStats, TechniqueControlDef, TechniqueRuntime } from '@shared/types/technique';
import { buildSkyVistaScene, createCloudWeatherTexture } from '@shared/scenes/sky-vista';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import skyVertSrc from './core/sky-quad.vert.glsl?raw';
import cloudFragSrc from './core/parallax-clouds.frag.glsl?raw';
import terrainVertSrc from './core/vista-terrain.vert.glsl?raw';
import terrainFragSrc from './core/vista-terrain.frag.glsl?raw';

// Seamless 256x256 2D Cloud Noise (R: Perlin-Worley cumulus, G: medium detail, B: wispy cirrus)
let cached2DCloudNoise: Uint8Array | null = null;

function hash2P(ix: number, iy: number, period: number, seed: number): [number, number] {
  const px = ((ix % period) + period) % period;
  const py = ((iy % period) + period) % period;
  const h1 = Math.sin(px * 127.1 + py * 311.7 + seed * 19.19) * 43758.5453;
  const h2 = Math.sin(px * 269.5 + py * 183.3 + seed * 47.31) * 43758.5453;
  return [h1 - Math.floor(h1), h2 - Math.floor(h2)];
}

function tileWorley2D(u: number, v: number, period: number, seed: number): number {
  const gx = u * period;
  const gy = v * period;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const fx = gx - ix;
  const fy = gy - iy;
  let minD2 = 1e9;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const [rx, ry] = hash2P(ix + dx, iy + dy, period, seed);
      const px = dx + rx - fx;
      const py = dy + ry - fy;
      const d2 = px * px + py * py;
      if (d2 < minD2) minD2 = d2;
    }
  }
  return 1.0 - Math.min(Math.sqrt(minD2), 1.0);
}

function tileValue2D(u: number, v: number, period: number, seed: number): number {
  const gx = u * period;
  const gy = v * period;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const fx = gx - ix;
  const fy = gy - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2P(ix, iy, period, seed)[0];
  const b = hash2P(ix + 1, iy, period, seed)[0];
  const c = hash2P(ix, iy + 1, period, seed)[0];
  const d = hash2P(ix + 1, iy + 1, period, seed)[0];
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function createCloud2DNoiseTexture(): THREE.DataTexture {
  const N = 256;
  if (!cached2DCloudNoise) {
    const data = new Uint8Array(N * N * 4);
    for (let y = 0; y < N; y++) {
      const v = (y + 0.5) / N;
      for (let x = 0; x < N; x++) {
        const u = (x + 0.5) / N;
        const pFbm =
          tileValue2D(u, v, 5, 1) * 0.52 +
          tileValue2D(u, v, 10, 2) * 0.30 +
          tileValue2D(u, v, 20, 3) * 0.18;
        const w1 = tileWorley2D(u, v, 6, 4);
        const w2 = tileWorley2D(u, v, 12, 5);
        const w3 = tileWorley2D(u, v, 20, 6);
        const cumulus = THREE.MathUtils.clamp((pFbm * 0.58 + (w1 * 0.65 + w2 * 0.35) * 0.42 - 0.18) / 0.72, 0, 1);
        const detail = THREE.MathUtils.clamp(w2 * 0.55 + w3 * 0.45, 0, 1);
        const cirrus = THREE.MathUtils.clamp(
          tileValue2D(u * 2.0, v * 0.5, 6, 9) * 0.6 + tileValue2D(u * 4.0, v * 1.0, 12, 11) * 0.4,
          0,
          1
        );
        const idx = (y * N + x) * 4;
        data[idx] = Math.round(cumulus * 255);
        data[idx + 1] = Math.round(detail * 255);
        data[idx + 2] = Math.round(cirrus * 255);
        data[idx + 3] = 255;
      }
    }
    cached2DCloudNoise = data;
  }
  const tex = new THREE.DataTexture(cached2DCloudNoise, N, N, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createBillboardParallaxCloudsRuntime(): TechniqueRuntime {
  const scene = new THREE.Scene();

  const params: Record<string, number | boolean | string> = {
    coverage: 0.56,
    windSpeed: 1.0,
    selfShadowSteps: 2,
    cirrusAmount: 0.65,
    silverLining: 1.1,
  };

  const cloudNoiseTex = createCloud2DNoiseTexture();
  const weatherTex = createCloudWeatherTexture();
  const sunDir = new THREE.Vector3(0.3, 0.2, -0.9).normalize();
  const viewProj = new THREE.Matrix4();
  const invViewProj = new THREE.Matrix4();

  const terrainMat = createRawGLSL3Material({
    vertexShader: terrainVertSrc,
    fragmentShader: terrainFragSrc,
    uniforms: {
      uCameraPos: { value: new THREE.Vector3() },
      uSunDir: { value: sunDir.clone() },
      uTime: { value: 0 },
      uIsLake: { value: 0 },
    },
  });

  const lakeMat = createRawGLSL3Material({
    vertexShader: terrainVertSrc,
    fragmentShader: terrainFragSrc,
    uniforms: {
      uCameraPos: { value: new THREE.Vector3() },
      uSunDir: { value: sunDir.clone() },
      uTime: { value: 0 },
      uIsLake: { value: 1 },
    },
  });

  const vista = buildSkyVistaScene(terrainMat, lakeMat);
  scene.add(vista.group);

  const skyGeo = new THREE.PlaneGeometry(2, 2);
  const skyMat = createRawGLSL3Material({
    vertexShader: skyVertSrc,
    fragmentShader: cloudFragSrc,
    uniforms: {
      uCloudNoiseTex: { value: cloudNoiseTex },
      uWeatherTex: { value: weatherTex },
      uInvViewProj: { value: new THREE.Matrix4() },
      uCameraPos: { value: new THREE.Vector3() },
      uSunDir: { value: sunDir.clone() },
      uTime: { value: 0 },
      uCoverage: { value: 0.56 },
      uWindSpeed: { value: 1.0 },
      uCirrusAmount: { value: 0.65 },
      uSilverLining: { value: 1.1 },
      uSelfShadowSteps: { value: 2 },
    },
    depthTest: true,
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  skyMesh.frustumCulled = false;
  skyMesh.renderOrder = 10;
  scene.add(skyMesh);

  return {
    id: 'sky-clouds/billboard-parallax-clouds',
    auxiliary: [vista.group],

    getControls(): TechniqueControlDef[] {
      return [
        { key: 'coverage', label: '云层覆盖率', type: 'number', min: 0.15, max: 0.9, step: 0.03, defaultValue: 0.56 },
        { key: 'windSpeed', label: '风速飘移倍率', type: 'number', min: 0.0, max: 3.0, step: 0.1, defaultValue: 1.0 },
        { key: 'selfShadowSteps', label: '向日偏移自阴影步数', type: 'number', min: 1, max: 3, step: 1, defaultValue: 2 },
        { key: 'cirrusAmount', label: '高空卷云权重', type: 'number', min: 0.0, max: 1.2, step: 0.05, defaultValue: 0.65 },
        { key: 'silverLining', label: '向阳银边散射强度', type: 'number', min: 0.2, max: 2.2, step: 0.1, defaultValue: 1.1 },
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

      terrainMat.uniforms.uSunDir.value.copy(sunDir);
      terrainMat.uniforms.uTime.value = elapsedSeconds;
      lakeMat.uniforms.uSunDir.value.copy(sunDir);
      lakeMat.uniforms.uTime.value = elapsedSeconds;

      skyMat.uniforms.uSunDir.value.copy(sunDir);
      skyMat.uniforms.uTime.value = elapsedSeconds;
      skyMat.uniforms.uCoverage.value = Number(params.coverage);
      skyMat.uniforms.uWindSpeed.value = Number(params.windSpeed);
      skyMat.uniforms.uCirrusAmount.value = Number(params.cirrusAmount);
      skyMat.uniforms.uSilverLining.value = Number(params.silverLining);
      skyMat.uniforms.uSelfShadowSteps.value = Number(params.selfShadowSteps);
    },

    prepareFrame() {
      // Zero offscreen passes required
    },

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera) {
      terrainMat.uniforms.uCameraPos.value.copy(camera.position);
      lakeMat.uniforms.uCameraPos.value.copy(camera.position);
      skyMat.uniforms.uCameraPos.value.copy(camera.position);

      viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      invViewProj.copy(viewProj).invert();
      skyMat.uniforms.uInvViewProj.value.copy(invViewProj);

      renderer.render(scene, camera);
    },

    getStats(): RuntimeStats {
      return {
        passes: 1,
        drawCalls: 4,
        triangles: 28600,
        activeRtCount: 0,
        estimatedRtBandwidthMb: 0,
        shadowMapRes: null,
        note: `0 额外 Pass · 3 层曲壳视差云 + ${params.selfShadowSteps} 步向日偏移自阴影（移动端 60fps 云海主力）`,
      };
    },

    dispose() {
      cloudNoiseTex.dispose();
      weatherTex.dispose();
      skyGeo.dispose();
      skyMat.dispose();
      terrainMat.dispose();
      lakeMat.dispose();
      vista.dispose();
    },
  };
}
