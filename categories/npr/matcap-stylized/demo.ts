import * as THREE from 'three';
import { createNprStage } from '@shared/scenes/npr-stage';
import { getSharedWhiteTexture } from '@shared/scenes/humanoid-rig';
import { computeLightDirection, countGeometryTriangles, stripGlslVersion } from '@shared/harness/shader-utils';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import matcapVertRaw from './core/matcap.vert.glsl?raw';
import matcapFragRaw from './core/matcap.frag.glsl?raw';

type MatCapStyle = 'anime-clay' | 'cel-ceramic' | 'bronze-sculpt' | 'jade-porcelain';

/**
 * Generates a crisp 256x256 procedural stylized spherical MatCap texture in memory
 * so the repo needs zero binary image bloat while showcasing distinct artistic styles.
 */
function buildProceduralMatCapTexture(style: MatCapStyle): THREE.DataTexture {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  const keyDir = new THREE.Vector3(0.45, 0.62, 0.64).normalize();
  const fillDir = new THREE.Vector3(-0.65, -0.25, 0.72).normalize();
  const halfVec = keyDir.clone().add(new THREE.Vector3(0, 0, 1)).normalize();
  const n = new THREE.Vector3();

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (x + 0.5) / size * 2 - 1;
      const ny = (y + 0.5) / size * 2 - 1;
      const r2 = nx * nx + ny * ny;
      const nz = Math.sqrt(Math.max(0.0, 1.0 - Math.min(r2, 1.0)));
      n.set(nx, ny, nz).normalize();

      const ndl = n.dot(keyDir);
      const ndh = Math.max(n.dot(halfVec), 0.0);
      const fill = Math.max(n.dot(fillDir), 0.0);
      const fresnel = Math.pow(1.0 - Math.max(n.z, 0.0), 2.8);

      let r = 0, g = 0, b = 0;
      if (style === 'anime-clay') {
        const band = THREE.MathUtils.smoothstep(ndl, -0.05, 0.12) * 0.55 + THREE.MathUtils.smoothstep(ndl, 0.45, 0.62) * 0.45;
        const spec = THREE.MathUtils.smoothstep(ndh, 0.92, 0.96) * 0.48;
        r = THREE.MathUtils.lerp(0.32, 1.0, band) + fresnel * 0.34 + spec;
        g = THREE.MathUtils.lerp(0.36, 0.97, band) + fresnel * 0.38 + spec;
        b = THREE.MathUtils.lerp(0.52, 0.92, band) + fresnel * 0.48 + spec * 0.95;
      } else if (style === 'cel-ceramic') {
        const step1 = THREE.MathUtils.smoothstep(ndl, 0.08, 0.13);
        const step2 = THREE.MathUtils.smoothstep(ndl, 0.62, 0.67);
        const spec = THREE.MathUtils.smoothstep(ndh, 0.955, 0.97) * 0.9;
        r = 0.25 + step1 * 0.52 + step2 * 0.22 + spec + fresnel * 0.22;
        g = 0.30 + step1 * 0.50 + step2 * 0.20 + spec + fresnel * 0.28;
        b = 0.45 + step1 * 0.42 + step2 * 0.14 + spec + fresnel * 0.36;
      } else if (style === 'bronze-sculpt') {
        const wrap = Math.max(ndl * 0.65 + 0.35, 0.0);
        const spec = Math.pow(ndh, 18.0) * 0.95 + Math.pow(ndh, 4.0) * 0.25;
        r = 0.16 + wrap * 0.68 + fill * 0.12 + spec * 1.0 + fresnel * 0.35;
        g = 0.11 + wrap * 0.48 + fill * 0.10 + spec * 0.78 + fresnel * 0.26;
        b = 0.08 + wrap * 0.28 + fill * 0.14 + spec * 0.42 + fresnel * 0.22;
      } else {
        // jade-porcelain
        const wrap = Math.pow(Math.max(ndl * 0.5 + 0.5, 0.0), 1.3);
        const sss = Math.pow(1.0 - Math.max(n.z, 0.0), 1.8) * 0.55;
        const spec = THREE.MathUtils.smoothstep(ndh, 0.93, 0.97) * 0.75;
        r = 0.12 + wrap * 0.34 + sss * 0.32 + spec;
        g = 0.28 + wrap * 0.58 + sss * 0.62 + spec;
        b = 0.26 + wrap * 0.52 + sss * 0.50 + spec;
      }

      const idx = (y * size + x) * 4;
      data[idx] = Math.min(255, Math.max(0, Math.round(r * 255)));
      data[idx + 1] = Math.min(255, Math.max(0, Math.round(g * 255)));
      data[idx + 2] = Math.min(255, Math.max(0, Math.round(b * 255)));
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, size, size);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

export function createMatCapStylizedRuntime(): TechniqueRuntime {
  const lightDir = new THREE.Vector3(0.5, 0.6, 0.6).normalize();
  const whiteTex = getSharedWhiteTexture();
  const vertSrc = stripGlslVersion(matcapVertRaw);
  const fragSrc = stripGlslVersion(matcapFragRaw);

  const matcapTextures: Record<MatCapStyle, THREE.DataTexture> = {
    'anime-clay': buildProceduralMatCapTexture('anime-clay'),
    'cel-ceramic': buildProceduralMatCapTexture('cel-ceramic'),
    'bronze-sculpt': buildProceduralMatCapTexture('bronze-sculpt'),
    'jade-porcelain': buildProceduralMatCapTexture('jade-porcelain'),
  };

  const params: Record<string, number | boolean | string> = {
    matcapStyle: 'anime-clay',
    albedoBlend: 0.78,
    matcapScale: 0.485,
    matcapStrength: 1.35,
    usePerspectiveFix: true,
  };

  const stage = createNprStage({
    defaultCharacter: 'xbot',
    createMaterial: ({ color, map, isSkinned, isGround }) =>
      new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: vertSrc,
        fragmentShader: fragSrc,
        defines: isSkinned ? { USE_SKINNING: '' } : undefined,
        uniforms: {
          uMatCapTex: { value: matcapTextures['anime-clay'] },
          uBaseMap: { value: map ?? whiteTex },
          uAlbedo: { value: color.clone() },
          uIsGround: { value: isGround ? 1.0 : 0.0 },
          uMatCapScale: { value: 0.485 },
          uAlbedoBlend: { value: 0.78 },
          uUsePerspectiveFix: { value: 1.0 },
          uMatCapStrength: { value: 1.35 },
        },
      }),
  });

  const controls: TechniqueControlDef[] = [
    {
      key: 'matcapStyle',
      label: 'MatCap 球面预设',
      type: 'select',
      options: [
        { label: '二次元粘土 (Anime Clay)', value: 'anime-clay' },
        { label: '赛璐璐釉瓷 (Cel Ceramic)', value: 'cel-ceramic' },
        { label: '雕塑古铜 (Bronze Sculpt)', value: 'bronze-sculpt' },
        { label: '次表面翡翠 (Jade Porcelain)', value: 'jade-porcelain' },
      ],
      defaultValue: 'anime-clay',
    },
    { key: 'albedoBlend', label: '保留模型原色比例', type: 'number', min: 0.0, max: 1.0, step: 0.05, defaultValue: 0.78 },
    { key: 'matcapStrength', label: '光照增益', type: 'number', min: 0.7, max: 2.0, step: 0.05, defaultValue: 1.35 },
    { key: 'matcapScale', label: '采样半径防黑边', type: 'number', min: 0.44, max: 0.498, step: 0.004, defaultValue: 0.485 },
    { key: 'usePerspectiveFix', label: '透视边缘矫正', type: 'boolean', defaultValue: true },
  ];

  const syncMaterial = (mat: THREE.Material, wireframe: boolean) => {
    if (!(mat instanceof THREE.RawShaderMaterial)) return;
    const style = String(params.matcapStyle) as MatCapStyle;
    mat.uniforms.uMatCapTex.value = matcapTextures[style] ?? matcapTextures['anime-clay'];
    mat.uniforms.uAlbedoBlend.value = Number(params.albedoBlend);
    mat.uniforms.uMatCapScale.value = Number(params.matcapScale);
    mat.uniforms.uMatCapStrength.value = Number(params.matcapStrength);
    mat.uniforms.uUsePerspectiveFix.value = params.usePerspectiveFix ? 1.0 : 0.0;
    mat.wireframe = wireframe;
  };

  return {
    id: 'npr/matcap-stylized',
    auxiliary: stage.auxiliary,
    getControls: () => controls,
    getParams: () => ({ ...params }),
    setParam: (k, v) => {
      params[k] = v;
    },
    update: (elapsed, constraints) => {
      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      stage.update(elapsed, constraints, lightDir);

      for (const p of stage.courtyard.props) syncMaterial(p.mesh.material as THREE.Material, constraints.showWireframe);
      const ch = stage.getCharacter();
      if (ch) {
        for (const sm of ch.skinnedMeshes) syncMaterial(sm.mesh.material as THREE.Material, constraints.showWireframe);
      }
    },
    prepareFrame: () => {},
    renderViewport: (renderer, camera, _viewport: ViewportRect, _constraints: GlobalConstraints) => {
      stage.updateSky(camera, lightDir);
      renderer.render(stage.scene, camera);
    },
    getStats: (): RuntimeStats => ({
      passes: 1,
      drawCalls: stage.courtyard.props.length + (stage.getCharacter()?.skinnedMeshes.length ?? 0) + 2,
      triangles: countGeometryTriangles(stage.scene),
      activeRtCount: 0,
      estimatedRtBandwidthMb: 0,
      shadowMapRes: null,
      note: '拖动右侧主光方位角/仰角：MatCap 明暗几乎不动（经典静态光照取舍）',
    }),
    dispose: () => {
      stage.dispose();
      Object.values(matcapTextures).forEach((t) => t.dispose());
    },
  };
}
