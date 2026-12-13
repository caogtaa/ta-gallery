import type { TechniqueControlDef, TechniqueRuntime } from '@shared/types/technique';
import { createMeadowRuntime } from '../meadow-stage';
import { grassGeometry } from './meadow';
import vert from './core/meadow.vert.glsl?raw';
import frag from './core/meadow.frag.glsl?raw';

const controls: TechniqueControlDef[] = [
  { key: 'view', label: '调试视图', type: 'select', defaultValue: 0,
    options: ['最终画面', '草根取色', '流动风场', '草叶弯曲权重', 'LOD 密度分布'].map((label, value) => ({label, value})) },
  { key: 'lod', label: '草叶优化', type: 'select', defaultValue: 2,
    options: ['全量绘制', '仅视锥裁剪', '视锥裁剪 + 渐进 LOD'].map((label, value) => ({label, value})) },
  { key: 'reach', label: 'LOD 距离倍率', type: 'number', min: .5, max: 2, step: .05, defaultValue: 1 },
  { key: 'inherit', label: '继承地表颜色', type: 'number', min: 0, max: 1, step: .01, defaultValue: 1 },
  { key: 'scale', label: '色块频率', type: 'number', min: .25, max: 3, step: .05, defaultValue: 1 },
  { key: 'autumn', label: '秋色', type: 'number', min: 0, max: 1, step: .01, defaultValue: 0 },
  { key: 'wind', label: '风浪强度', type: 'number', min: 0, max: 1.5, step: .05, defaultValue: .78 },
  { key: 'height', label: '草叶高度', type: 'number', min: .3, max: 1.6, step: .05, defaultValue: 1 },
  { key: 'density', label: '草叶密度 · %', type: 'number', min: 0, max: 100, step: 5, defaultValue: 90 },
  { key: 'flowers', label: '黄色野花', type: 'boolean', defaultValue: true },
];

const budgets = {low: 44000, medium: 90000, high: 140000};

export function createGhibliGrassRuntime(): TechniqueRuntime {
  const lod = grassGeometry(budgets.high);
  return createMeadowRuntime({
    id: 'foliage/ghibli-grass', controls, budgets, lod, vert, frag,
    describe(stats, submitted, budget, view) {
      stats.note = `草叶提交 ${submitted} / ${budget} 片 · ${3 * submitted} 三角形`;
      stats.diagnostic = view === 4 ? {
        title: stats.note,
        hint: `索引列表 ${(submitted * Uint32Array.BYTES_PER_ELEMENT / 1024).toFixed(1)} KiB，累计更新 ${lod.indexUpdates} 次。绿为全密度，黄为渐进减密，红为远景保留层。`,
      } : undefined;
    },
  });
}
