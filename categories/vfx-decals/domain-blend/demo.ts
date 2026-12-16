import * as T from 'three';
import { stormCourt } from '../../rain/storm';
import { createDrops } from '../../rain/streak-splash/demo';
import { slider, menu, settings, toggle, stats } from '@shared/harness/lab-controls';
import { computeLightDirection, createRawGLSL3Material } from '@shared/harness/shader-utils';
import type { TechniqueRuntime } from '@shared/types/technique';
import vertexShader from './core/domain.vert.glsl?raw';
import fragmentShader from './core/domain.frag.glsl?raw';
export function createRuntime(): TechniqueRuntime {
  const { api, p } = settings([
    toggle('auto', '自动扩张 / Auto', false),
    slider('radius', '半径 / Radius', 5.3, 0, 24, 0.05),
    slider('x', '球心 X / Center', -2, -7, 7),
    slider('z', '球心 Z / Center', -3, -12, 5),
    slider('edge', '过渡宽度 / Width', 0.34, 0.04, 2),
    slider('glow', '边界光 / Glow', 1, 0, 2),
    menu('mode', '显示 / View', [
      '合成 / Composite',
      '晴 / Day',
      '雨 / Rain',
      '球形遮罩 / Mask',
      '边界 / Edge',
    ]),
  ]);
  const light = new T.Vector3(),
    court = stormCourt(light);
  const a = new T.WebGLRenderTarget(1, 1),
    b = a.clone();
  a.depthTexture = new T.DepthTexture(1, 1, T.UnsignedIntType);
  a.texture.name = 'Day';
  b.texture.name = 'Rain';
  a.depthTexture.name = 'World reconstruction';
  const drops = createDrops();
  drops.geometry.instanceCount = 24000;
  drops.material.uniforms.uWind.value = 2;
  const sun = new T.Scene(),
    storm = new T.Scene();
  const floor = new T.Mesh(
    new T.PlaneGeometry(160, 160).rotateX(-Math.PI / 2),
    new T.ShaderMaterial({
      vertexShader:
        'varying vec3 p; void main(){p=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `varying vec3 p; void main(){
vec2 cell=p.xz/vec2(1.5,.9);cell.x+=mod(floor(cell.y),2.)*.5;
vec2 seam=abs(fract(cell)-.5);
float h=fract(sin(dot(floor(cell),vec2(2.3,19.3)))*452.3);
float sun=smoothstep(-.25,.25,sin(p.x*.91+p.z*.53)+.45);
float line=smoothstep(.47,.5,max(seam.x,seam.y));
vec3 col=mix(vec3(.38,.36,.42),vec3(.97,.79,.51),.41+.44*sun)*(.82+.18*h-.35*line);
gl_FragColor=vec4(mix(col,vec3(.89,.86,.85),smoothstep(6.,28.,length(p))),1.);}`,
    }),
  );
  const bright = court.group.clone();
  bright.remove(bright.getObjectByName('Wet stone')!);
  const materials: T.ShaderMaterial[] = [];
  bright.traverse((obj) => {
    if (obj instanceof T.Points) obj.visible = false;
    if (obj instanceof T.Mesh) {
      const m = (obj.material = obj.material.clone());
      m.uniforms.uLight = { value: light };
      m.fragmentShader = m.fragmentShader.replace(
        /}\s*$/,
        'gl_FragColor.rgb=pow(gl_FragColor.rgb,vec3(.61))*vec3(1.42,1.05,.77)+vec3(.09,.03,.01);}',
      );
      materials.push(m);
    }
  });
  sun.add(bright, floor);
  storm.add(court.group, drops);
  const invVP = new T.Matrix4(),
    center = new T.Vector3();
  const uniforms = {
    day: { value: a.texture },
    night: { value: b.texture },
    depth: { value: a.depthTexture },
    invVP: { value: invVP },
    center: { value: center },
    radius: { value: 0 },
    edge: { value: 0 },
    glow: { value: 0 },
    mode: { value: 0 },
  };
  const quad = new T.Mesh(
    new T.PlaneGeometry(2, 2),
    createRawGLSL3Material({ vertexShader, fragmentShader, uniforms, depthTest: false, depthWrite: false }),
  );
  quad.frustumCulled = false;
  const post = new T.Scene();
  post.add(quad);
  let core = false,
    captured = false;
  return {
    id: 'vfx-decals/domain-blend',
    ...api,
    inputScenes: [sun, storm],
    setCoreOnly(v) {
      core = v;
      captured = false;
    },
    update(t, c) {
      computeLightDirection(c.lightAzimuthDeg, c.lightElevationDeg, light);
      for (const m of [...materials, court.mat, floor.material, court.floor]) m.wireframe = c.showWireframe;
      drops.material.uniforms.uTime.value = t;
      center.set(+p.x, 0, +p.z);
      uniforms.radius.value = p.auto ? +p.radius * (1 + 0.95 * Math.sin(t * 0.82)) : +p.radius;
      uniforms.edge.value = +p.edge;
      uniforms.glow.value = +p.glow;
      uniforms.mode.value = +p.mode;
    },
    prepareFrame() {},
    renderViewport(r, cam, v, c) {
      const scale = r.getPixelRatio() * { low: 0.5, medium: 0.83, high: 1 }[c.qualityTier];
      const w = Math.max(1, Math.round(v.width * scale)),
        h = Math.max(1, Math.round(v.height * scale));
      if (!core || !captured || w !== a.width || h !== a.height) {
        invVP.multiplyMatrices(cam.matrixWorld, cam.projectionMatrixInverse);
        court.height.value = h;
        a.setSize(w, h);
        b.setSize(w, h);
        r.setRenderTarget(a);
        r.clear();
        r.render(sun, cam);
        r.setRenderTarget(b);
        r.clear();
        r.render(storm, cam);
        captured = true;
      }
      r.setRenderTarget(null);
      r.render(post, cam);
    },
    getStats: () =>
      stats(
        core ? 1 : 3,
        core ? 1 : 9,
        core ? 2 : 2 * court.triangles + 48006,
        2,
        (a.width * a.height * (core ? 12 : 24)) / 1048576,
      ),
    dispose() {
      a.dispose();
      b.dispose();
      for (const m of materials) m.dispose();
      for (const o of [floor, drops, quad]) {
        o.geometry.dispose();
        o.material.dispose();
      }
      court.dispose();
    },
  };
}
