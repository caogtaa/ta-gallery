import * as THREE from 'three';

/**
 * Strips `#version 300 es` when feeding standalone GLSL ES 3.00 files into
 * Three.js RawShaderMaterial({ glslVersion: THREE.GLSL3 }), which prepends
 * `#version 300 es` automatically.
 */
export function stripGlslVersion(source: string): string {
  return source.replace(/^\s*#version\s+300\s+es\s*\r?\n/, '');
}

/**
 * Convenience factory creating a Three.js GLSL3 RawShaderMaterial from standalone
 * `#version 300 es` shader files without duplicating stripGlslVersion boilerplate.
 */
export function createRawGLSL3Material(params: THREE.ShaderMaterialParameters): THREE.RawShaderMaterial {
  return new THREE.RawShaderMaterial({
    ...params,
    glslVersion: THREE.GLSL3,
    vertexShader: params.vertexShader ? stripGlslVersion(params.vertexShader) : undefined,
    fragmentShader: params.fragmentShader ? stripGlslVersion(params.fragmentShader) : undefined,
  });
}

/**
 * Returns normalized light direction pointing FROM origin TOWARD the directional light.
 */
export function computeLightDirection(azimuthDeg: number, elevationDeg: number, out = new THREE.Vector3()): THREE.Vector3 {
  const az = THREE.MathUtils.degToRad(azimuthDeg);
  const el = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(elevationDeg, 8, 86));
  const cosEl = Math.cos(el);
  return out.set(Math.sin(az) * cosEl, Math.sin(el), Math.cos(az) * cosEl).normalize();
}

export interface OrthoShadowFrustum {
  camera: THREE.OrthographicCamera;
  viewProjMatrix: THREE.Matrix4;
  worldFrustumSize: number;
  near: number;
  far: number;
}

export function createOrthoShadowFrustum(halfExtent = 9.5, near = 1.0, far = 34.0): OrthoShadowFrustum {
  const camera = new THREE.OrthographicCamera(-halfExtent, halfExtent, halfExtent, -halfExtent, near, far);
  return {
    camera,
    viewProjMatrix: new THREE.Matrix4(),
    worldFrustumSize: halfExtent * 2,
    near,
    far,
  };
}

const _lightUp = new THREE.Vector3(0, 1, 0);
const _lightPos = new THREE.Vector3();
const _origin = new THREE.Vector3(0, 0, 0);

/**
 * Updates orthographic shadow camera with world-space texel snapping to minimize
 * shadow-edge crawling during subtle light/camera adjustments.
 */
export function updateOrthoShadowFrustum(
  frustum: OrthoShadowFrustum,
  lightDir: THREE.Vector3,
  shadowMapSize: number
): void {
  const dist = 16.0;
  _lightPos.copy(lightDir).multiplyScalar(dist);
  frustum.camera.position.copy(_lightPos);
  frustum.camera.up.copy(_lightUp);
  frustum.camera.lookAt(_origin);
  frustum.camera.updateMatrixWorld(true);

  // World-space texel snapping in light view space to stabilize shadow edges
  const texelSize = frustum.worldFrustumSize / Math.max(1, shadowMapSize);
  const originInLight = _origin.clone().applyMatrix4(frustum.camera.matrixWorldInverse);
  const snapX = Math.floor(originInLight.x / texelSize) * texelSize - originInLight.x;
  const snapY = Math.floor(originInLight.y / texelSize) * texelSize - originInLight.y;

  const half = frustum.worldFrustumSize * 0.5;
  frustum.camera.left = -half - snapX;
  frustum.camera.right = half - snapX;
  frustum.camera.top = half - snapY;
  frustum.camera.bottom = -half - snapY;
  frustum.camera.updateProjectionMatrix();

  frustum.viewProjMatrix.multiplyMatrices(frustum.camera.projectionMatrix, frustum.camera.matrixWorldInverse);
}

/**
 * Analytical RT bandwidth estimate (MB/frame) assuming 1 write pass + 1 full read pass.
 */
export function estimateShadowMapBandwidthMb(resolution: number, bytesPerPixel = 4): number {
  const bytes = resolution * resolution * bytesPerPixel * 2;
  return Number((bytes / (1024 * 1024)).toFixed(2));
}

export function countGeometryTriangles(scene: THREE.Object3D): number {
  let tris = 0;
  scene.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.visible) {
      const geo = obj.geometry;
      if (geo.index) {
        tris += geo.index.count / 3;
      } else if (geo.attributes.position) {
        tris += geo.attributes.position.count / 3;
      }
    }
  });
  return Math.round(tris);
}
