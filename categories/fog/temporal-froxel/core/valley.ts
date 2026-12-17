import * as T from 'three';
import { createFogValley, type ValleyLayout, type FogValleyMesh } from '@shared/scenes/fog-valley';

export const layout: GPUVertexBufferLayout = {
  arrayStride: 48,
  attributes: [
    { shaderLocation: 0, offset: 0, format: 'float32x3' },
    { shaderLocation: 1, offset: 12, format: 'float32x3' },
    { shaderLocation: 2, offset: 24, format: 'float32x4' },
    { shaderLocation: 3, offset: 40, format: 'float32x2' },
  ],
};

export function valleyGeometry(device: GPUDevice, scene: ValleyLayout) {
  let map: T.Texture | null = null;
  const valley = createFogValley((props) => {
    if (props.map) map = props.map;
    return new T.MeshBasicMaterial({ map: props.map });
  }, scene);
  function upload(data: Float32Array | Uint32Array, usage: number) {
    const buffer = device.createBuffer({ size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(buffer, 0, data.buffer as ArrayBuffer, data.byteOffset, data.byteLength);
    return buffer;
  }
  function item({ mesh, baseColor, isTerrain, castsShadow }: FogValleyMesh, index: number) {
    const geo = mesh.geometry;
    const a = geo.attributes;
    const data = new Float32Array(a.position.count * 12);
    const rgb = baseColor.toArray();
    for (let i = 0; i < a.position.count; i++) {
      const o = i * 12;
      for (let k = 0; k < 3; k++) {
        data[o + k] = a.position.getComponent(i, k);
        data[o + 3 + k] = a.normal.getComponent(i, k);
        data[o + 6 + k] = rgb[k] * (isTerrain ? a.color.getComponent(i, k) : 1);
      }
      data[o + 9] = Number(!!(mesh.material as T.MeshBasicMaterial).map);
      data[o + 10] = a.uv?.getX(i) ?? 0;
      data[o + 11] = a.uv?.getY(i) ?? 0;
    }
    const ids = geo.index
      ? new Uint32Array(geo.index.array)
      : Uint32Array.from({ length: a.position.count }, (_, i) => i);
    const v = upload(data, GPUBufferUsage.VERTEX);
    const indices = upload(ids, GPUBufferUsage.INDEX);
    return {
      castsShadow,
      triangles: ids.length / 3,
      draw(pass: GPURenderPassEncoder) {
        pass.setVertexBuffer(0, v);
        pass.setIndexBuffer(indices, 'uint32');
        pass.drawIndexed(ids.length, 1, 0, 0, index);
      },
    };
  }
  function texture(image?: HTMLImageElement) {
    const size: [number, number] = [image?.width ?? 1, image?.height ?? 1];
    const tex = device.createTexture({
      format: 'rgba8unorm',
      size,
      usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    if (image)
      device.queue.copyExternalImageToTexture({ source: image, flipY: true }, { texture: tex }, size);
    else device.queue.writeTexture({ texture: tex }, new Uint8Array([255, 255, 255, 255]), {}, size);
    return tex;
  }
  const items: ReturnType<typeof item>[] = [];
  let matrices = new Float32Array(0);
  let models: GPUBuffer;
  let stone = texture();
  let loaded = false;
  return {
    valley,
    items,
    get models() {
      return models;
    },
    get stone() {
      return stone;
    },
    update(t: number, animate: boolean) {
      valley.updateAnimation(t, animate);
      let changed = false;
      if (items.length !== valley.meshes.length) {
        while (items.length < valley.meshes.length)
          items.push(item(valley.meshes[items.length], items.length));
        matrices = new Float32Array(items.length * 16);
        models?.destroy();
        models = device.createBuffer({
          size: matrices.byteLength,
          usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
        });
        changed = true;
      }
      const image = map?.image as HTMLImageElement | undefined;
      if (!loaded && image?.width) {
        stone.destroy();
        stone = texture(image);
        changed = loaded = true;
      }
      valley.meshes.forEach(({ mesh }, i) => mesh.matrixWorld.toArray(matrices, i * 16));
      device.queue.writeBuffer(models, 0, matrices);
      return changed;
    },
  };
}
