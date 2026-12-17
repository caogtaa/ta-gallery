import * as T from 'three';
import type { NprStageController } from '@shared/scenes/npr-stage';

// Static meshes have one joint. Skinned meshes index a pair of world-space
// palettes so moving limbs have a different velocity from the character root.
export function geometry(
  device: GPUDevice,
  stage: NprStageController,
  layout: GPUBindGroupLayout,
  frame: GPUBuffer,
) {
  const U = GPUBufferUsage;
  function upload(data: Float32Array | Uint32Array, usage: number) {
    const b = device.createBuffer({ size: data.byteLength, usage: usage | U.COPY_DST });
    device.queue.writeBuffer(b, 0, data.buffer as ArrayBuffer, data.byteOffset, data.byteLength);
    return b;
  }
  const sampler = device.createSampler({
    minFilter: 'linear',
    magFilter: 'linear',
    addressModeU: 'repeat',
    addressModeV: 'repeat',
  });
  const maps = new Map<T.Texture | null, GPUTexture>();
  function albedo(map: T.Texture | null) {
    const cached = maps.get(map);
    if (cached) return cached;
    const image = map?.image as ImageBitmap | undefined;
    const tex = device.createTexture({
      size: [image?.width ?? 1, image?.height ?? 1],
      format: 'rgba8unorm-srgb',
      usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    if (image)
      device.queue.copyExternalImageToTexture({ source: image, flipY: map!.flipY }, { texture: tex }, [
        image.width,
        image.height,
      ]);
    else device.queue.writeTexture({ texture: tex }, new Uint8Array([255, 255, 255, 255]), {}, [1, 1]);
    maps.set(map, tex);
    return tex;
  }
  function item(mesh: T.Mesh, color: T.Color, map: T.Texture | null, id: number) {
    const skin = mesh instanceof T.SkinnedMesh ? mesh : null;
    const g = mesh.geometry,
      a = g.attributes;
    const n = a.position.count,
      joints = skin?.skeleton.bones.length ?? 1;
    const data = new Float32Array(n * 20);
    const head = skin?.skeleton.bones.map((b: T.Bone) => /head|eye|jaw/i.test(b.name));
    for (let i = 0; i < n; i++) {
      const o = i * 20;
      for (let k = 0; k < 3; k++) {
        data[o + k] = a.position.getComponent(i, k);
        data[o + 4 + k] = a.normal.getComponent(i, k);
      }
      data[o + 3] = a.uv?.getX(i) ?? 0;
      data[o + 7] = a.uv?.getY(i) ?? 0;
      let influence = 0;
      for (let k = 0; k < 4; k++) {
        const index = a.skinIndex?.getComponent(i, k) ?? 0;
        const weight = a.skinWeight?.getComponent(i, k) ?? Number(k === 0);
        data[o + 8 + k] = index;
        data[o + 12 + k] = weight;
        if (head?.[index]) influence += weight;
      }
      color.toArray(data, o + 16);
      data[o + 19] = influence > 0.45 ? 4 : id;
    }
    const v = upload(data, U.VERTEX);
    const ids = g.index ? new Uint32Array(g.index.array) : Uint32Array.from({ length: n }, (_, i) => i);
    const index = upload(ids, U.INDEX);
    const palette = new Float32Array(joints * 32);
    const matrices = upload(palette, U.STORAGE);
    const group = device.createBindGroup({
      layout,
      entries: [
        { binding: 0, resource: { buffer: frame } },
        { binding: 1, resource: { buffer: matrices } },
        { binding: 2, resource: albedo(map).createView() },
        { binding: 3, resource: sampler },
      ],
    });
    const m = new T.Matrix4(),
      joint = new T.Matrix4();
    let initial = true;
    return {
      triangles: ids.length / 3,
      update() {
        if (!skin && !initial) return;
        if (skin) skin.skeleton.update();
        for (let j = 0; j < joints; j++) {
          m.copy(mesh.matrixWorld);
          if (skin)
            m.multiply(skin.bindMatrixInverse)
              .multiply(joint.fromArray(skin.skeleton.boneMatrices, j * 16))
              .multiply(skin.bindMatrix);
          m.toArray(palette, 32 * j);
          if (initial) palette.copyWithin(j * 32 + 16, j * 32, j * 32 + 16);
        }
        device.queue.writeBuffer(matrices, 0, palette);
        for (let j = 0; j < joints; j++) palette.copyWithin(j * 32 + 16, j * 32, j * 32 + 16);
        initial = false;
      },
      draw(pass: GPURenderPassEncoder) {
        pass.setBindGroup(0, group);
        pass.setVertexBuffer(0, v);
        pass.setIndexBuffer(index, 'uint32');
        pass.drawIndexed(ids.length);
      },
      dispose() {
        v.destroy();
        index.destroy();
        matrices.destroy();
      },
    };
  }
  const background = stage.courtyard.props.map((p) => item(p.mesh, p.baseColor, null, p.isFoliage ? 2 : 1));
  let actor: ReturnType<typeof item>[] = [];
  let last: ReturnType<typeof stage.getCharacter> = null;
  return {
    update() {
      stage.scene.updateMatrixWorld(true);
      const character = stage.getCharacter(),
        changed = character !== last;
      if (changed) {
        for (const a of actor) a.dispose();
        for (const [key, tex] of maps)
          if (key) {
            tex.destroy();
            maps.delete(key);
          }
        actor = character?.skinnedMeshes.map((p) => item(p.mesh, p.color, p.map, 3)) ?? [];
        last = character;
      }
      for (const o of background) o.update();
      for (const o of actor) o.update();
      return changed;
    },
    draws(core: boolean) {
      return core ? actor : background.concat(actor);
    },
    memory() {
      return [...maps.values()].reduce((n, t) => n + t.width * t.height * 4, 0);
    },
    get textures() {
      return maps.size;
    },
  };
}
