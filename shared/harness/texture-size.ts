import * as T from 'three';

// Logical GPU payload for the sampled texture. Excludes alignment, staging copies and MSAA surfaces.
export function textureSize(t: T.Texture): number | null {
  const cube = t instanceof T.CubeTexture;
  const image = cube ? t.image?.[0] : t.image;
  const src = image?.image ?? image;
  let w = src?.videoWidth || src?.width,
    h = src?.videoHeight || src?.height;
  if (!w || !h) return null;
  let depth = src.depth || 1;
  const levels = t.generateMipmaps
    ? 1 + Math.floor(Math.log2(Math.max(w, h, t instanceof T.Data3DTexture ? depth : 1)))
    : Math.max(1, t.mipmaps?.length ?? 0);
  let bytes = 0;
  try {
    for (let i = 0; i < levels; i++) {
      const pixels = w * h;
      const plane =
        t.format === T.DepthStencilFormat
          ? pixels * 4
          : t.format === T.DepthFormat
            ? pixels * (t.type === T.UnsignedShortType ? 2 : 4)
            : T.TextureUtils.getByteLength(w, h, t.format, t.type);
      bytes += plane * depth * (cube ? 6 : 1);
      w = Math.max(1, w >> 1);
      h = Math.max(1, h >> 1);
      if (t instanceof T.Data3DTexture) depth = Math.max(1, depth >> 1);
    }
  } catch {
    return null;
  }
  return Number.isFinite(bytes) ? bytes : null;
}
