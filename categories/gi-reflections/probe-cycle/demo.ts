import { cycle } from '../cycle';
import frag from './core/probes.frag.glsl?raw';
export const createRuntime = () => cycle('gi-reflections/probe-cycle', frag);
