import * as THREE from 'three';
import { createRawGLSL3Material } from '@shared/harness/shader-utils';
import simulation from './core/simulation.frag.glsl?raw';
import fire from './core/fire.frag.glsl?raw';

const vertex = `
in vec3 position;
in vec2 uv;
out vec2 vUv;
#ifdef SHEET
uniform mat4 modelViewMatrix, projectionMatrix;
#endif
void main() {
  vUv = uv;
  #ifdef SHEET
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
  #else
  gl_Position = vec4(position.xy,0.,1.);
  #endif
}`;

export const stepTime = 1 / 60;
export function makeFluid(renderer: THREE.WebGLRenderer, size: number, iterations: number) {
  const half = renderer.extensions.has('EXT_color_buffer_float');
  const defines = half ? {} : { BYTE_GRID: 1 };
  function target(format: THREE.PixelFormat = THREE.RGBAFormat, linear = false) {
    const filter = linear ? THREE.LinearFilter : THREE.NearestFilter;
    return new THREE.WebGLRenderTarget(size, size, {
      depthBuffer: false, type: half ? THREE.HalfFloatType : THREE.UnsignedByteType,
      format: half ? format : THREE.RGBAFormat, minFilter: filter, magFilter: filter,
    });
  }
  const state = target(THREE.RGBAFormat,true), temp = target(THREE.RGBAFormat,true);
  const deriv = target(THREE.RGFormat);
  let pressure = target(THREE.RedFormat), next = target(THREE.RedFormat);
  const glow = new THREE.WebGLRenderTarget(size / 4, size / 4, {
    depthBuffer: false, format: THREE.RedFormat, generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  });
  const uniforms = {
    uGrid: { value: size }, uDt: { value: stepTime }, uTime: { value: 0 },
    uState: { value: state.texture }, uDeriv: { value: deriv.texture },
    uPressure: { value: pressure.texture }, uGlow: { value: glow.texture },
    uSource: { value: new THREE.Vector2() }, uMotion: { value: new THREE.Vector2() },
    uRing: { value: new THREE.Vector2() }, uRingMotion: { value: new THREE.Vector2() },
    uAxis: { value: new THREE.Vector2() }, uBarrel: { value: false },
    uWind: { value: 0 }, uCurl: { value: 1 }, uFuel: { value: 1 }, uRadius: { value: .06 },
    uView: { value: 0 }, uBloom: { value: 1 }, uViolet: { value: false },
  };
  function pass(name: string) {
    return createRawGLSL3Material({
      vertexShader: vertex, fragmentShader: simulation, uniforms,
      defines: { ...defines, [name]: 1 }, depthTest: false, depthWrite: false,
    });
  }
  const advect = pass('ADVECT'), derivatives = pass('DERIVATIVES'), jacobi = pass('JACOBI');
  const project = pass('PROJECT'), downsample = pass('GLOW');
  const camera = new THREE.Camera();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2,2),advect);
  quad.frustumCulled = false;
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(9,9),createRawGLSL3Material({
    vertexShader: vertex, fragmentShader: fire, uniforms,
    defines: { ...defines, SHEET: 1 }, transparent: true, premultipliedAlpha: true,
    depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
  }));
  function draw(material: THREE.RawShaderMaterial, output: THREE.WebGLRenderTarget) {
    quad.material = material;
    renderer.setRenderTarget(output);
    renderer.render(quad,camera);
  }
  function reset() {
    const c = renderer.getClearColor(new THREE.Color()), a = renderer.getClearAlpha();
    const zero = half ? 0 : 128/255;
    renderer.setClearColor(new THREE.Color(zero,zero,0),0);
    for (const rt of [state,deriv,pressure]) {
      renderer.setRenderTarget(rt);
      renderer.clear(true,false,false);
    }
    renderer.setClearColor(c,a);
  }
  function step() {
    draw(advect,temp);
    uniforms.uState.value = temp.texture;
    draw(derivatives,deriv);
    for (let i=0; i<iterations; i++) {
      draw(jacobi,next);
      [pressure,next] = [next,pressure];
      uniforms.uPressure.value = pressure.texture;
    }
    draw(project,state);
    uniforms.uState.value = state.texture;
  }
  return {
    size, iterations, sheet, uniforms, reset, step,
    glow: () => draw(downsample,glow),
    // Approximate one full write and one subsequent read per pass.
    stepBytes: size*size*2*(half ? 20+2*iterations : 12+4*iterations),
    dispose() {
      for (const resource of [state,temp,deriv,pressure,next,glow,advect,derivatives,jacobi,
        project,downsample,quad.geometry,sheet.geometry,sheet.material]) resource.dispose();
      sheet.removeFromParent();
    },
  };
}
