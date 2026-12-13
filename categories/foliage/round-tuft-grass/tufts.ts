import * as THREE from 'three';
import { height, sequence } from '../ghibli-grass/meadow';
import { GrassLod } from '../ghibli-grass/lod';

// Each channel is a separate coverage mask. Rounded lobes are specified in
// 128 x 64 texels, bottom to top, as [center x, center y, radius x, radius y].
const silhouettes = [
  [[63,15,54,14],[19,21,15,13],[38,28,14,19],[62,32,16,28],[87,28,14,17],[107,20,16,14]],
  [[63,15,51,14],[21,24,17,18],[44,33,14,23],[64,29,12,17],[86,30,15,20],[108,22,15,11]],
  [[64,14,52,13],[17,21,12,11],[34,26,12,17],[51,31,10,21],[70,30,13,16],[90,31,12,25],[110,22,14,16]],
  [[65,16,54,15],[24,23,19,15],[50,32,17,23],[77,33,16,25],[102,25,20,16]],
];

function mipmapped(data: Uint8Array, width: number, height: number) {
  const map = new THREE.DataTexture(data, width, height);
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

export function tuftMasks() {
  const data = new Uint8Array(128 * 64 * 4);
  silhouettes.forEach((lobes, channel) => {
    for (let y = 0; y < 64; y++) for (let x = 0; x < 128; x++) {
      let d = Infinity;
      for (const [cx, cy, rx, ry] of lobes) {
        const dx = x + .5 - cx - (y - cy) * (cx - 64) * .006;
        d = Math.min(d, (dx / rx) ** 2 + ((y + .5 - cy) / ry) ** 2);
      }
      data[4 * (128 * y + x) + channel] = Math.round(255 * THREE.MathUtils.clamp((1 - d) * 4 + .5, 0, 1));
    }
  });
  return mipmapped(data, 128, 64);
}

// Bake the meadow's two noise bands into leaf green RGB and a golden-season
// pigment weight in A. Filtering happens on the baked colors.
export function groundPaint(field: THREE.DataTexture) {
  const {width, height} = field.image;
  const data = field.image.data as Uint8Array;
  const rgba = new Uint8Array(width * height * 4);
  const {lerp, smoothstep} = THREE.MathUtils;
  const palette = [[38,89,80], [67,120,68], [110,154,55], [153,188,66], [193,209,91]];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    const detail = (y * 3 % height) * width + (x * 2 % width);
    const f = .5 + (data[i*2]/255 - .5) * .92 + (data[i*2+1]/255 - .5) * .52
      + (data[detail*2+1]/255 - .5) * .45;
    const t = 4 * smoothstep(f, .12, .88);
    const k = Math.min(3, Math.floor(t));
    for (let c = 0; c < 3; c++) rgba[i*4+c] = Math.round(lerp(palette[k][c], palette[k+1][c], t-k));
    rgba[i*4+3] = Math.round(255 * smoothstep(f, .17, .81));
  }
  const map = mipmapped(rgba, width, height);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  return map;
}

export function tuftGeometry(count: number) {
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([
    -.5,0,0,  .5,0,0,  -.5,1,0,  .5,1,0,
  ], 3));
  geo.setIndex([0,1,2, 2,1,3]);
  const data = GrassLod.allocate(count);
  const random = sequence(4061);
  for (let i = 0; i < count; i++) {
    const x = (random() - .5) * 48;
    const z = (random() - .5) * 48 - 3;
    const fade = 1 - THREE.MathUtils.smoothstep(Math.max(Math.abs(x), Math.abs(z + 3)), 20, 24);
    const width = (.48 + random() * .41) * fade;
    data.set([x, height(x, z), z, width, Math.floor(random() * 4), random() * 2 - 1,
      random() < .5 ? -1 : 1, .39 + .13 * random()], i * GrassLod.stride);
  }
  return new GrassLod(geo, data, count);
}
