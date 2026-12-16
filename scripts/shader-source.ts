import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

// Material snippets run inside the shared skinned portrait fragment shader.
// Invalidate their offline reports whenever the host shader changes.
const extensions: Record<string, string> = {
  'rain/character-rain/wet.glsl': 'RAIN_SKIN',
  'npr/toon-sss/bands.glsl': 'SKIN_BANDS',
};

export function shaderSource(root: string, key: string, snippet: string) {
  const extension = extensions[key];
  if (!extension) return { source: snippet, extension };
  const host = fs.readFileSync(path.join(root, 'npr/face-shadow-lab/core/portrait.frag.glsl'), 'utf8');
  const source = '#define ' + extension + ' 1\n' + host.replace('// MATERIAL_EXTENSION', () => snippet);
  return { source, extension };
}

export function shaderHash(root: string, key: string, snippet: string) {
  const { source } = shaderSource(root, key, snippet);
  return createHash('sha256').update(source.replace(/\r\n/g, '\n')).digest('hex');
}
