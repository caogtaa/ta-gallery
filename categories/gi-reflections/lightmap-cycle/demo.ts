import { cycle } from '../cycle';
import { bake } from './core/lightmap';
import frag from './core/lightmap.frag.glsl?raw';
export const createRuntime = () => cycle('gi-reflections/lightmap-cycle', frag, [bake(false), bake(true)]);
