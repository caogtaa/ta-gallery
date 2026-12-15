import * as THREE from 'three';
import {
  createMeadowProps,
  createMeadowSkyBackdrop,
  MEADOW_GRASS_HALF,
  MEADOW_SIZE,
  sampleMeadowHeight,
  sampleMeadowNormal,
  sampleMeadowPathMask,
} from '@shared/scenes/foliage-meadow';
import { computeLightDirection, createRawGLSL3Material } from '@shared/harness/shader-utils';
import type {
  GlobalConstraints,
  RuntimeStats,
  TechniqueControlDef,
  TechniqueRuntime,
  ViewportRect,
} from '@shared/types/technique';
import terrainVertSrc from './core/pixel-terrain.vert.glsl?raw';
import terrainFragSrc from './core/pixel-terrain.frag.glsl?raw';
import grassVertSrc from './core/pixel-grass.vert.glsl?raw';
import grassFragSrc from './core/pixel-grass.frag.glsl?raw';
import upscaleVertSrc from './core/pixel-upscale.vert.glsl?raw';
import upscaleFragSrc from './core/pixel-upscale.frag.glsl?raw';

function hash1(i: number, seed: number): number {
  const n = Math.sin(i * 127.1 + seed * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

/**
 * Author a crisp 32x8 pixel-art sprite atlas (4 variants of 8x8 pixel tufts, 0 KB binary assets).
 * Legend per pixel:
 *   '.' = transparent (alpha 0)
 *   '1' = root shadow grass pixel (R=45)
 *   '2' = mid blade grass pixel (R=155)
 *   '3' = bright sunlit blade tip (R=255)
 *   'F' = wildflower petal pixel (G=255, R=230)
 */
function createPixelGrassSpriteAtlas(): THREE.DataTexture {
  const variants: string[][] = [
    // Variant 0: Classic 3-blade t3ssel8r curved tuft (row 0 = top, row 7 = root)
    [
      '....3...',
      '..3.2...',
      '..2.2.3.',
      '.22.2.2.',
      '.122222.',
      '.112211.',
      '..1111..',
      '..1111..',
    ],
    // Variant 1: Dense 4-blade windswept clump
    [
      '.....3..',
      '.3..32..',
      '.2..22.3',
      '.22.2222',
      '22222121',
      '.121211.',
      '.111111.',
      '..1111..',
    ],
    // Variant 2: Short twin-blade under-story tuft
    [
      '........',
      '........',
      '..3..3..',
      '..2..2..',
      '.22.22..',
      '.12221..',
      '..1111..',
      '..1111..',
    ],
    // Variant 3: Meadow tuft crowned with tiny pixel wildflower
    [
      '...FF...',
      '...FF...',
      '..322.3.',
      '..222.2.',
      '.221222.',
      '.111211.',
      '..1111..',
      '..1111..',
    ],
  ];

  const width = 32;
  const height = 8;
  const data = new Uint8Array(width * height * 4);

  for (let v = 0; v < 4; v++) {
    const grid = variants[v];
    for (let row = 0; row < 8; row++) {
      // Flip vertically so WebGL UV y=0 is bottom root and y=1 is top tip!
      const texY = 7 - row;
      const line = grid[row];
      for (let col = 0; col < 8; col++) {
        const ch = line[col];
        const texX = v * 8 + col;
        const idx = (texY * width + texX) * 4;
        if (ch === '.') {
          data[idx + 0] = 0;
          data[idx + 1] = 0;
          data[idx + 2] = 0;
          data[idx + 3] = 0;
        } else if (ch === '1') {
          data[idx + 0] = 45;
          data[idx + 1] = 0;
          data[idx + 2] = 0;
          data[idx + 3] = 255;
        } else if (ch === '2') {
          data[idx + 0] = 155;
          data[idx + 1] = 0;
          data[idx + 2] = 0;
          data[idx + 3] = 255;
        } else if (ch === '3') {
          data[idx + 0] = 255;
          data[idx + 1] = 0;
          data[idx + 2] = 0;
          data[idx + 3] = 255;
        } else if (ch === 'F') {
          data[idx + 0] = 235;
          data[idx + 1] = 255;
          data[idx + 2] = 0;
          data[idx + 3] = 255;
        }
      }
    }
  }

  const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Build shared foliage-meadow terrain mesh shaded with t3ssel8r's 4-band toon palette */
function createPixelMeadowGround(): {
  mesh: THREE.Mesh;
  material: THREE.RawShaderMaterial;
  dispose: () => void;
} {
  const segs = 128;
  const geo = new THREE.PlaneGeometry(MEADOW_SIZE, MEADOW_SIZE, segs, segs);
  geo.rotateX(-Math.PI * 0.5);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, sampleMeadowHeight(pos.getX(i), pos.getZ(i)));
  }
  geo.computeVertexNormals();

  const material = createRawGLSL3Material({
    vertexShader: terrainVertSrc,
    fragmentShader: terrainFragSrc,
    uniforms: {
      uLightDir: { value: new THREE.Vector3(-0.59, 0.47, -0.66).normalize() },
      uTime: { value: 0 },
      uWindStrength: { value: 0.75 },
      uQuantizeWind: { value: 1 },
    },
  });

  const mesh = new THREE.Mesh(geo, material);
  return {
    mesh,
    material,
    dispose: () => {
      geo.dispose();
      material.dispose();
    },
  };
}

/** Build GPU-instanced pixel-art grass clumps storing static world root + static terrain normal (t3ssel8r V2!) */
function buildPixelGrassInstances(clumpCount: number): THREE.InstancedBufferGeometry {
  const quadCorners = new Float32Array([
    -0.5, 0.0,
     0.5, 0.0,
     0.5, 1.0,
    -0.5, 1.0,
  ]);
  const indices = [0, 1, 2, 0, 2, 3];

  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('aQuadCorner', new THREE.BufferAttribute(quadCorners, 2));
  geo.setIndex(indices);

  const posVariant = new Float32Array(clumpCount * 4);
  const normalScale = new Float32Array(clumpCount * 4);
  const tmpN = new THREE.Vector3();

  let placed = 0;
  let attempt = 0;
  const maxAttempts = clumpCount * 3;
  while (placed < clumpCount && attempt < maxAttempts) {
    const u = hash1(attempt, 2.3);
    const v = hash1(attempt, 4.7);
    const rx = (u * 2.0 - 1.0) * (MEADOW_GRASS_HALF + 4.8);
    const rz = (v * 2.0 - 1.0) * (MEADOW_GRASS_HALF + 4.8);
    attempt++;

    const pathMask = sampleMeadowPathMask(rx, rz);
    if (pathMask > 0.36 && hash1(attempt, 8.9) < pathMask * 1.45) continue;

    // Slight world-space stratification prevents clumped pileups while remaining natural
    const ry = sampleMeadowHeight(rx, rz) - 0.02;
    sampleMeadowNormal(rx, rz, tmpN);

    const rVar = hash1(attempt, 13.1);
    // ~8% wildflowers (variant 3), ~92% three grass clump shapes (variants 0..2)
    const variant = rVar > 0.92 ? 3 : Math.floor(rVar * 3.26) % 3;
    const scaleMul = hash1(attempt, 19.7) > 0.72 ? 1.25 : 1.0;

    posVariant[placed * 4 + 0] = rx;
    posVariant[placed * 4 + 1] = ry;
    posVariant[placed * 4 + 2] = rz;
    posVariant[placed * 4 + 3] = variant;

    normalScale[placed * 4 + 0] = tmpN.x;
    normalScale[placed * 4 + 1] = tmpN.y;
    normalScale[placed * 4 + 2] = tmpN.z;
    normalScale[placed * 4 + 3] = scaleMul;
    placed++;
  }

  geo.setAttribute('aInstancePosVariant', new THREE.InstancedBufferAttribute(posVariant, 4));
  geo.setAttribute('aInstanceNormalScale', new THREE.InstancedBufferAttribute(normalScale, 4));
  geo.instanceCount = placed;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3, 0), MEADOW_GRASS_HALF * 1.8);
  return geo;
}

/** Create padded low-resolution RT with LinearFilter Color (for t3ssel8r sharp-bilinear AA) + NearestFilter Depth */
function createLowResPixelTarget(width: number, height: number): THREE.WebGLRenderTarget {
  const depthTexture = new THREE.DepthTexture(width, height);
  depthTexture.format = THREE.DepthFormat;
  depthTexture.type = THREE.UnsignedIntType;
  depthTexture.minFilter = THREE.NearestFilter;
  depthTexture.magFilter = THREE.NearestFilter;

  return new THREE.WebGLRenderTarget(width, height, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: true,
    depthTexture,
  });
}

export function createPixelArtGrassRuntime(): TechniqueRuntime {
  const scene = new THREE.Scene();
  const sky = createMeadowSkyBackdrop();
  scene.add(sky.mesh);

  const ground = createPixelMeadowGround();
  scene.add(ground.mesh);

  const lightDir = new THREE.Vector3(-0.59, 0.47, -0.66).normalize();
  const props = createMeadowProps(lightDir);
  scene.add(props.group);

  const spriteAtlas = createPixelGrassSpriteAtlas();

  const grassMat = createRawGLSL3Material({
    vertexShader: grassVertSrc,
    fragmentShader: grassFragSrc,
    side: THREE.DoubleSide,
    depthWrite: true,
    depthTest: true,
    uniforms: {
      uSpriteAtlas: { value: spriteAtlas },
      uLightDir: { value: lightDir.clone() },
      uLowResSize: { value: new THREE.Vector2(322, 182) },
      uCamRight: { value: new THREE.Vector3(1, 0, 0) },
      uCamUp: { value: new THREE.Vector3(0, 1, 0) },
      uTime: { value: 0 },
      uWindStrength: { value: 0.75 },
      uAnchorSnap: { value: 1 },
      uQuantizeWind: { value: 1 },
      uIsOrtho: { value: 1 },
    },
  });

  const clumpCount = 8200;
  const grassGeo = buildPixelGrassInstances(clumpCount);
  const grassMesh = new THREE.Mesh(grassGeo, grassMat);
  grassMesh.frustumCulled = false;
  scene.add(grassMesh);

  let lowResRT = createLowResPixelTarget(322, 182);
  let rtW = 322;
  let rtH = 182;

  const postScene = new THREE.Scene();
  const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const postQuadGeo = new THREE.PlaneGeometry(2, 2);
  const postMat = createRawGLSL3Material({
    vertexShader: upscaleVertSrc,
    fragmentShader: upscaleFragSrc,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uLowResColor: { value: lowResRT.texture },
      uLowResDepth: { value: lowResRT.depthTexture },
      uLowResSize: { value: new THREE.Vector2(322, 182) },
      uSubpixelOffset: { value: new THREE.Vector2(0, 0) },
      uNear: { value: 0.25 },
      uFar: { value: 180.0 },
      uIsOrtho: { value: 1 },
      uSharpAA: { value: 1 },
      uEnableOutlines: { value: 1 },
    },
  });
  postScene.add(new THREE.Mesh(postQuadGeo, postMat));

  // Dedicated Orthographic camera for t3ssel8r texel-snapped rendering
  const orthoCam = new THREE.OrthographicCamera(-10, 10, 10, -10, -50, 180);
  const meadowFocus = new THREE.Vector3(0.0, 2.0, -4.5);
  const camOffset = new THREE.Vector3();
  const camRight = new THREE.Vector3();
  const camUp = new THREE.Vector3();
  const camFwd = new THREE.Vector3();

  const params: Record<string, number | boolean | string> = {
    stabilityMode: 'ortho-texel-snap',
    pixelScale: '4',
    sharpAA: true,
    enableOutlines: true,
    quantizeWind: true,
    windStrength: 0.75,
  };

  let elapsedSaved = 0;

  const ensureLowResTarget = (vpWidth: number, vpHeight: number, scaleDiv: number) => {
    const innerW = Math.max(96, Math.round(vpWidth / scaleDiv));
    const innerH = Math.max(64, Math.round(vpHeight / scaleDiv));
    // Pad by +2 texels so sub-pixel camera offset shifting never reveals border clamping!
    const wantW = innerW + 2;
    const wantH = innerH + 2;
    if (wantW !== rtW || wantH !== rtH) {
      lowResRT.dispose();
      lowResRT = createLowResPixelTarget(wantW, wantH);
      rtW = wantW;
      rtH = wantH;
      postMat.uniforms.uLowResColor.value = lowResRT.texture;
      postMat.uniforms.uLowResDepth.value = lowResRT.depthTexture;
      postMat.uniforms.uLowResSize.value.set(rtW, rtH);
      grassMat.uniforms.uLowResSize.value.set(rtW, rtH);
    }
  };

  return {
    id: 'foliage/pixel-art-grass',
    auxiliary: [sky.mesh, ground.mesh, props.group],

    getControls(): TechniqueControlDef[] {
      return [
        {
          key: 'stabilityMode',
          label: '防抖与相机稳定策略 (拖拽旋转对比!)',
          type: 'select',
          options: [
            { label: '正交 Texel 吸附 + 亚像素补偿 + 1:1 草锚点锁 (t3ssel8r)', value: 'ortho-texel-snap' },
            { label: '正交 Texel 锁 + 15° 离散旋转角 (零斜线爬行)', value: 'ortho-discrete-yaw' },
            { label: '无防抖透视对照 (旋转立即暴露 Mixel 沸腾!)', value: 'naive-perspective' },
          ],
          defaultValue: 'ortho-texel-snap',
        },
        {
          key: 'pixelScale',
          label: '像素画缩放倍率 (虚拟低分屏)',
          type: 'select',
          options: [
            { label: '2× (精细像素)', value: '2' },
            { label: '3× (标准像素)', value: '3' },
            { label: '4× (经典 320×180 感)', value: '4' },
            { label: '5× (复古大像素)', value: '5' },
          ],
          defaultValue: '4',
        },
        { key: 'sharpAA', label: 't3ssel8r Texel-Space 抗旋转蠕动滤波', type: 'boolean', defaultValue: true },
        { key: 'enableOutlines', label: '低分深度轮廓描边与凸边提亮', type: 'boolean', defaultValue: true },
        { key: 'quantizeWind', label: '像素定格阶梯风动 (8 FPS 步进)', type: 'boolean', defaultValue: true },
        { key: 'windStrength', label: '草原滚动阵风强度', type: 'number', min: 0.0, max: 1.5, step: 0.05, defaultValue: 0.75 },
      ];
    },

    getParams() {
      return { ...params };
    },

    setParam(key, value) {
      params[key] = value;
    },

    update(elapsed: number, constraints: GlobalConstraints) {
      computeLightDirection(constraints.lightAzimuthDeg, constraints.lightElevationDeg, lightDir);
      if (constraints.animate) elapsedSaved = elapsed;

      const wind = Number(params.windStrength);
      const qWind = params.quantizeWind ? 1 : 0;

      ground.material.uniforms.uLightDir.value.copy(lightDir);
      ground.material.uniforms.uTime.value = elapsedSaved;
      ground.material.uniforms.uWindStrength.value = wind;
      ground.material.uniforms.uQuantizeWind.value = qWind;
      ground.material.wireframe = constraints.showWireframe;

      grassMat.uniforms.uLightDir.value.copy(lightDir);
      grassMat.uniforms.uTime.value = elapsedSaved;
      grassMat.uniforms.uWindStrength.value = wind;
      grassMat.uniforms.uQuantizeWind.value = qWind;
      grassMat.wireframe = constraints.showWireframe;

      postMat.uniforms.uSharpAA.value = params.sharpAA ? 1 : 0;
      postMat.uniforms.uEnableOutlines.value = params.enableOutlines ? 1 : 0;
    },

    prepareFrame() {
      // Low-res render runs inside renderViewport so aspect & camera match Single / Split / Side-by-Side accurately.
    },

    renderViewport(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, vp: ViewportRect) {
      const scaleDiv = Math.max(2, parseInt(String(params.pixelScale), 10) || 4);
      ensureLowResTarget(vp.width, vp.height, scaleDiv);

      const mode = String(params.stabilityMode);
      const useOrtho = mode !== 'naive-perspective';
      const innerW = rtW - 2;
      const innerH = rtH - 2;

      camera.updateMatrixWorld();
      let activeCam: THREE.Camera = camera;

      if (useOrtho) {
        // Derive matching orthographic view from OrbitControls camera around meadowFocus
        camOffset.copy(camera.position).sub(meadowFocus);
        const dist = Math.max(4.0, camOffset.length());
        const horiz = Math.hypot(camOffset.x, camOffset.z);
        let yaw = Math.atan2(camOffset.x, camOffset.z);

        // Mode 2: Snap camera yaw to discrete 15-degree steps to eliminate continuous diagonal pixel crawl!
        if (mode === 'ortho-discrete-yaw') {
          const stepRad = THREE.MathUtils.degToRad(15.0);
          yaw = Math.round(yaw / stepRad) * stepRad;
          orthoCam.position.set(
            meadowFocus.x + Math.sin(yaw) * horiz,
            camera.position.y,
            meadowFocus.z + Math.cos(yaw) * horiz
          );
        } else {
          orthoCam.position.copy(camera.position);
        }
        orthoCam.up.set(0, 1, 0);
        orthoCam.lookAt(meadowFocus);
        orthoCam.updateMatrixWorld(true);

        // Compute exact world-space texel footprint on the orthographic plane
        const orthoHeight = 2.0 * dist * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) * 0.86;
        const texelH = orthoHeight / innerH;
        const texelW = (orthoHeight * camera.aspect) / innerW;

        // Extract view-space Right/Up basis for t3ssel8r texel-grid snapping!
        orthoCam.matrixWorld.extractBasis(camRight, camUp, camFwd);
        const projX = orthoCam.position.dot(camRight);
        const projY = orthoCam.position.dot(camUp);
        const snapX = Math.round(projX / texelW) * texelW;
        const snapY = Math.round(projY / texelH) * texelH;

        // Residual fractional error -> compensated smoothly in Pass 2 upscale blit!
        const errTexelX = (projX - snapX) / texelW;
        const errTexelY = (projY - snapY) / texelH;
        postMat.uniforms.uSubpixelOffset.value.set(errTexelX / rtW, errTexelY / rtH);

        // Lock camera origin strictly to the discrete view-space texel grid!
        orthoCam.position.addScaledVector(camRight, snapX - projX);
        orthoCam.position.addScaledVector(camUp, snapY - projY);

        const halfW = texelW * rtW * 0.5;
        const halfH = texelH * rtH * 0.5;
        orthoCam.left = -halfW;
        orthoCam.right = halfW;
        orthoCam.top = halfH;
        orthoCam.bottom = -halfH;
        orthoCam.near = -50.0;
        orthoCam.far = 160.0;
        orthoCam.updateProjectionMatrix();
        orthoCam.updateMatrixWorld(true);

        activeCam = orthoCam;
        grassMat.uniforms.uAnchorSnap.value = 1;
        grassMat.uniforms.uIsOrtho.value = 1;
        grassMat.uniforms.uCamRight.value.copy(camRight);
        grassMat.uniforms.uCamUp.value.copy(camUp);

        postMat.uniforms.uIsOrtho.value = 1;
        postMat.uniforms.uNear.value = orthoCam.near;
        postMat.uniforms.uFar.value = orthoCam.far;
      } else {
        // Naive Perspective baseline: no camera texel snap, no sub-pixel offset, no 1:1 billboard anchor lock
        camera.matrixWorld.extractBasis(camRight, camUp, camFwd);
        grassMat.uniforms.uAnchorSnap.value = 0;
        grassMat.uniforms.uIsOrtho.value = 0;
        grassMat.uniforms.uCamRight.value.copy(camRight);
        grassMat.uniforms.uCamUp.value.copy(camUp);

        postMat.uniforms.uSubpixelOffset.value.set(0, 0);
        postMat.uniforms.uIsOrtho.value = 0;
        postMat.uniforms.uNear.value = camera.near;
        postMat.uniforms.uFar.value = camera.far;
      }

      // Pass 1: Render 3D scene + instanced pixel grass into padded low-resolution RT (color + hardware depth)
      sky.update(camera, lightDir);
      renderer.setScissorTest(false);
      renderer.setRenderTarget(lowResRT);
      renderer.clear(true, true, true);
      renderer.render(scene, activeCam);

      // Pass 2: Upscale low-res RT to viewport with sub-pixel offset compensation, texel-space AA & depth outlines
      renderer.setRenderTarget(null);
      renderer.setScissorTest(true);
      renderer.setViewport(vp.x, vp.y, vp.width, vp.height);
      renderer.setScissor(vp.scissorX, vp.scissorY, vp.scissorWidth, vp.scissorHeight);
      renderer.clear(true, true, false);
      renderer.render(postScene, postCam);
    },

    getStats(): RuntimeStats {
      const bwMb = ((rtW * rtH * 8) * 2) / (1024 * 1024);
      const modeTag =
        params.stabilityMode === 'ortho-discrete-yaw'
          ? '正交像素锁 + 15°离散旋转'
          : params.stabilityMode === 'naive-perspective'
            ? '透视对照（旋转易抖动/Mixel）'
            : '正交 Texel 锁 + 亚像素补偿 + 1:1 草锚点';
      return {
        passes: 2,
        drawCalls: 16,
        triangles: (grassGeo.instanceCount ?? clumpCount) * 2 + 128 * 128 * 2,
        activeRtCount: 1,
        estimatedRtBandwidthMb: Number(bwMb.toFixed(2)),
        shadowMapRes: null,
        note: `低分 RT (${rtW - 2}×${rtH - 2}) · ${modeTag}`,
      };
    },

    dispose() {
      lowResRT.dispose();
      spriteAtlas.dispose();
      grassGeo.dispose();
      grassMat.dispose();
      postQuadGeo.dispose();
      postMat.dispose();
      props.dispose();
      ground.dispose();
      sky.dispose();
    },
  };
}
