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
 * Places the orthographic shadow camera along `lightDir`, looking at the world origin.
 *
 * The frustum is scene-anchored (fixed half extent, fixed target), so nothing in the
 * light basis moves while the camera orbits and no texel snapping is required. Texel
 * snapping only pays off when the shadow frustum follows the main camera; note that it
 * cannot stabilize edges while the *light direction* itself changes, because that
 * rotates the whole light basis.
 */
export function updateOrthoShadowFrustum(
  frustum: OrthoShadowFrustum,
  lightDir: THREE.Vector3,
  _shadowMapSize: number
): void {
  const dist = 16.0;
  _lightPos.copy(lightDir).multiplyScalar(dist);
  frustum.camera.position.copy(_lightPos);
  frustum.camera.up.copy(_lightUp);
  frustum.camera.lookAt(_origin);
  frustum.camera.updateMatrixWorld(true);

  const half = frustum.worldFrustumSize * 0.5;
  frustum.camera.left = -half;
  frustum.camera.right = half;
  frustum.camera.top = half;
  frustum.camera.bottom = -half;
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
