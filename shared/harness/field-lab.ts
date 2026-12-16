import * as T from 'three';
import { createRawGLSL3Material } from './shader-utils';

export function fullscreen(fragmentShader: string, uniforms: Record<string, T.IUniform>) {
  const material = createRawGLSL3Material({
    fragmentShader,
    uniforms,
    depthWrite: false,
    depthTest: false,
    vertexShader: `#version 300 es
 precision highp float;
 in vec3 position;
 out vec2 uv;
 void main(){uv=position.xy*.5+.5;gl_Position=vec4(position.xy,0.,1.);}`,
  });
  const mesh = new T.Mesh(new T.PlaneGeometry(2, 2), material);
  mesh.frustumCulled = false;
  const scene = new T.Scene();
  scene.add(mesh);
  const camera = new T.OrthographicCamera();
  return {
    scene,
    material,
    draw(r: T.WebGLRenderer, target: T.WebGLRenderTarget | null) {
      r.setRenderTarget(target);
      r.render(scene, camera);
    },
    dispose() {
      mesh.geometry.dispose();
      material.dispose();
    },
  };
}

export function fieldRT(n: number, name: string, float = false) {
  const target = new T.WebGLRenderTarget(n, n, {
    depthBuffer: false,
    type: float ? T.HalfFloatType : T.UnsignedByteType,
    minFilter: T.NearestFilter,
    magFilter: T.NearestFilter,
  });
  target.texture.name = name;
  return target;
}

export function instanced(vertices: number) {
  const g = new T.InstancedBufferGeometry();
  // Keep a position attribute for Three's draw-count bookkeeping. Positions come from gl_VertexID.
  g.setAttribute('position', new T.BufferAttribute(new Float32Array(vertices * 3), 3));
  return g;
}
