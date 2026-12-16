import asset from '../assets/garden/courtyard.bytes?url';

// gzip payload: vertex count, 16 RGBA8 layers, then 14 byte planes
// (mm XYZ, baked RGB, layer, signed fixed-point UV) and delta-coded uint32 indices.
export async function loadGarden() {
  const response = await fetch(asset);
  if (!response.ok || !response.body) throw Error('Garden mesh unavailable');
  const data = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const n = new Uint32Array(data, 0, 1)[0];
  const pixels = new Uint8Array(data, 4, 256 * 256 * 16 * 4);
  const start = 4 + pixels.length;
  const planes = new Uint8Array(data, start, n * 14);
  const records = new Uint8Array(n * 14);
  for (let j = 0; j < 14; j++) for (let i = 0; i < n; i++) records[i * 14 + j] = planes[j * n + i];
  const words = new Int16Array(records.buffer);
  const coords = new Float32Array(n * 2);
  const vertices = new Float32Array(n * 4);
  const packed = new Uint32Array(vertices.buffer);
  const reader = new DataView(records.buffer);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < 3; j++) vertices[i * 4 + j] = words[i * 7 + j] * 0.001;
    packed[i * 4 + 3] = reader.getUint32(14 * i + 6, true);
    coords[i * 2] = words[i * 7 + 5] / 4096;
    coords[i * 2 + 1] = words[i * 7 + 6] / 4096;
  }
  const indices = new Uint32Array(data.slice(start + n * 14));
  for (let i = 1; i < indices.length; i++) indices[i] += indices[i - 1];
  return { vertices, coords, pixels: pixels.slice(), indices };
}
