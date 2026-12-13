import * as THREE from 'three';

export const Part = { face: 1, hair: 2, eye: 3, iris: 4, skin: 5, cloth: 6 } as const;
export type Piece = { geometry: THREE.BufferGeometry; id: number; map: THREE.Texture };
export type Portrait = {
  name: string;
  pieces: Piece[];
  rig: ReturnType<typeof import('./motion').createAoiRig>;
};
export function release(portrait: Portrait) {
  portrait.rig.dispose();
  const maps = new Set<THREE.Texture>();
  for (const p of portrait.pieces) {
    p.geometry.dispose();
    maps.add(p.map);
  }
  maps.forEach((t) => t.dispose());
}
