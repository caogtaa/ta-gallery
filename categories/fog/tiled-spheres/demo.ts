import * as T from 'three';
import { slider, toggle, menu, stats } from '@shared/harness/lab-controls';
import { computeStudy } from '@shared/harness/compute-study';
import { fullscreen } from '@shared/harness/field-lab';
import code from './core/lanterns.wgsl?raw';
import fragment from './core/analytic.frag.glsl?raw';
import lamps from './garden-lights.json';
import { loadGarden } from '@shared/scenes/garden';
export { loadGarden };
const id = 'fog/tiled-spheres';

function spheres() {
  const result: number[] = [];
  // Stone lamps and garden spotlights also carry a broader, dimmer layer.
  const extra = lamps.filter((l) => l[3] === 1 || l[3] === 2);
  for (const [x, y, z, kind, power, range] of lamps) {
    const warm = kind !== 2;
    const radius = [1.36, 1.62, 2.05, 2.4][kind] + 0.08 * range;
    result.push(
      x,
      y,
      z,
      radius,
      ...(warm ? [1, 0.46, 0.14] : [0.16, 0.54, 0.75]),
      (warm ? 0.34 : 0.115) * Math.min(1.3, 0.86 + 0.12 * Math.sqrt(power)),
    );
  }
  for (const [x, y, z, kind] of extra) {
    result.push(
      x,
      y,
      z,
      kind === 1 ? 3.6 : 4.5,
      ...(kind === 1 ? [1, 0.48, 0.15, 0.095] : [0.16, 0.48, 0.7, 0.08]),
    );
  }
  // Beyond the 42 authored volumes, add low-intensity layers for load testing.
  for (let i = 0; i < 70; i++) {
    const start = (i % lamps.length) * 8;
    const [x, y, z, r, red, green, blue] = result.slice(start, start + 7);
    result.push(x, y + 0.4 + 0.35 * Math.floor(i / lamps.length), z, r * 0.85, red, green, blue, 0.06);
  }
  return new Float32Array(result);
}
export function createRuntime(
  adapter: GPUAdapter | null | undefined,
  garden: Awaited<ReturnType<typeof loadGarden>>,
) {
  const capacity = 131072,
    balls = spheres();
  return computeStudy(
    {
      id,
      code,
      controls: [
        menu(
          'path',
          '路径 / Path',
          ['逐球叠加 / Spheres', '分块全屏 / Tiled fullscreen', '分块实例 / Instanced tiles'],
          2,
        ),
        toggle('local', '灯光雾 / Local fog'),
        toggle('mask', '仅看雾层 / Fog layer', false),
        slider('count', '雾球 / Spheres', 42, 0, 112, 1),
        slider('radius', '半径倍率 / Radius', 1, 0.25, 2),
        slider('gain', '局部浓度 / Intensity', 0.79, 0, 2),
        slider('air', '指数雾 / Atmosphere', 0.053, 0, 0.15, 0.001),
        menu('tile', '分块 / Tile', ['8', '16', '32', '64'], 2),
        menu('view', '显示 / View', ['合成 / Fog', '列表热力 / Load', '网格 / Grid']),
        toggle('clip', '深度截断 / Clip'),
      ],
      unsupported: ['path', 'tile', 'view'],
      labels: ['classify', 'Garden', 'Mist'],
      buffers: { 1: balls, 2: 128, 3: 16, 4: garden.vertices, 7: garden.indices, 8: garden.coords },
      arrayMap: { slot: 9, size: 256, layers: 16, pixels: garden.pixels },
      depthSlot: 6,
      aliases: { 5: 2 },
      read: 3,
      isolate: true,
      plan(p, _t, _dt, w, h, _c, n, core) {
        let tile = 8 << +p.tile;
        while (Math.ceil(w / tile) * Math.ceil(h / tile) > capacity) tile *= 2;
        const x = Math.ceil(w / tile),
          y = Math.ceil(h / tile),
          path = +p.path;
        return {
          storage: path ? { slot: 2, bytes: x * y * 128 } : undefined,
          compute: path
            ? [{ fn: 'classify', slots: [0, 1, 2, 3], x: Math.ceil(x / 4), y: Math.ceil(y / 4) }]
            : [],
          clear: [3],
          background: core || p.mask ? [0, 0, 0, 1] : [0.19384, 0.28495, 0.33962, 1],
          params: [+p.count, +p.radius, p.local ? +p.gain : 0, tile, path, +p.view, +p.clip, +p.air, +p.mask],
          draw: [
            { fn: 'path', slots: [0, 4, 8, 9, 10], vertices: garden.indices.length, indexBuffer: 7, aux: true },
            { fn: 'mist', slots: [0, 1, 5, 6], vertices: 6, count: [+p.count, 1, x * y][path], add: true },
          ],
          title: path ? tile + '² · ' + n[0] + '/' + x * y + ' tiles' : p.count + ' spheres',
          hint: path
            ? '峰值 / Peak ' + n[2] + ' · 溢出 / Overflow ' + n[1] + ' · ' + ((x * y) / 8).toFixed(1) + ' KiB'
            : '逐球混合 / Additive bounds',
        };
      },
      fallback(p) {
        const scene = new T.Scene();
        const geo = new T.BufferGeometry();
        geo.setAttribute(
          'position',
          new T.InterleavedBufferAttribute(new T.InterleavedBuffer(garden.vertices, 4), 3, 0),
        );
        geo.setAttribute(
          'tint',
          new T.InterleavedBufferAttribute(
            new T.InterleavedBuffer(new Uint8Array(garden.vertices.buffer), 16),
            4,
            12,
            true,
          ),
        );
        geo.setAttribute('uv', new T.BufferAttribute(garden.coords, 2));
        const atlas = new T.DataArrayTexture(garden.pixels, 256, 256, 16);
        atlas.wrapS = atlas.wrapT = T.RepeatWrapping;
        atlas.magFilter = atlas.minFilter = T.LinearFilter;
        atlas.needsUpdate = true;
        geo.setIndex(new T.BufferAttribute(garden.indices, 1));
        const params = new T.Vector4();
        const mat = new T.ShaderMaterial({
          side: T.DoubleSide,
          uniforms: { params: { value: params }, atlas: { value: atlas } },
          vertexShader: `
 attribute vec4 tint;
 varying vec4 pigment; varying vec2 tex;
 varying vec3 world;
 void main(){pigment=tint;tex=uv;world=position;gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);}`,
          fragmentShader: `
 varying vec4 pigment; varying vec2 tex;
 varying vec3 world;
 uniform vec4 params;uniform highp sampler2DArray atlas;
 void main(){
 float layer=floor(pigment.a*255.+.5);
 vec4 albedo=texture(atlas,vec3(tex,min(layer,15.)));
 if(layer<1.5&&albedo.a<.34)discard;
 vec3 base=pigment.rgb;
 if(layer<16.)base*=.45+1.1*albedo.rgb;
 if(layer==2.)base+=texture(atlas,vec3(tex,12.)).rgb*vec3(1.8,1.25,.67);
 if(layer>254.)base+=vec3(.025,.085,.11);
 gl_FragColor=vec4(mix(base,vec3(.19384,.28495,.33962),1.-exp(-length(cameraPosition-world)*params.w)),1.);
 }`,
        });
        const mesh = new T.Mesh(geo, mat);
        scene.add(mesh);
        const rt = new T.WebGLRenderTarget(2, 2, { depthTexture: new T.DepthTexture(2, 2) });
        const inv = new T.Matrix4(),
          eye = new T.Vector3(),
          clip = { value: true };
        const mask = { value: false };
        const post = fullscreen(fragment, {
          mask,
          inv: { value: inv },
          eye: { value: eye },
          params: { value: params },
          clip,
          balls: { value: balls },
          depthMap: { value: rt.depthTexture },
          base: { value: rt.texture },
        });
        return {
          id,
          auxiliary: [mesh],
          getControls: () => [],
          getParams: () => p,
          setParam() {},
          prepareFrame() {},
          update() {
            mask.value = !!p.mask;
            params.set(+p.count, +p.radius, p.local ? +p.gain : 0, +p.air);
            clip.value = !!p.clip;
          },
          renderViewport(r, cam, v) {
            inv.multiplyMatrices(cam.matrixWorld, cam.projectionMatrixInverse);
            eye.copy(cam.position);
            rt.setSize(Math.round(v.width * r.getPixelRatio()), Math.round(v.height * r.getPixelRatio()));
            r.setRenderTarget(rt);
            r.clear();
            r.render(scene, cam);
            post.draw(r, null);
          },
          getStats: () => ({
            ...stats(2, 2, garden.indices.length / 3 + 2, 1, (rt.width * rt.height * 16) / 1048576),
            diagnostic: { title: 'Analytic', hint: '全屏解析球 / No Compute tiles' },
          }),
          dispose() {
            post.dispose();
            rt.dispose();
            geo.dispose();
            mat.dispose();
            atlas.dispose();
          },
        };
      },
    },
    adapter,
  );
}
