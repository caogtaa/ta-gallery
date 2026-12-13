import type { TechniqueControlDef, TechniqueRuntime } from '@shared/types/technique';
import { createMeadowRuntime } from '../meadow-stage';
import { groundPaint, tuftGeometry, tuftMasks } from './tufts';
import vert from './core/tuft.vert.glsl?raw';
import frag from './core/tuft.frag.glsl?raw';

const controls: TechniqueControlDef[] = [
  { key: 'view', label: '调试视图', type: 'select', defaultValue: 0,
    options: ['最终画面', '地表颜色贴图', '四种草簇轮廓', '颜色 Mip 层级', 'LOD 密度分布'].map((label, value) => ({label, value})) },
  { key: 'season', label: '地表配色', type: 'select', defaultValue: 0,
    options: ['青绿与金黄', '青绿', '金黄'].map((label, value) => ({label, value})) },
  { key: 'curvedDepth', label: '弧面深度', type: 'boolean', defaultValue: true },
  { key: 'variant', label: '草簇贴图', type: 'select', defaultValue: 0,
    options: ['随机混合', '五瓣', '侧倾', '细瓣', '宽瓣'].map((label, value) => ({label, value})) },
  { key: 'tilt', label: '随机转角 · ±°', type: 'number', min: 0, max: 30, step: 1, defaultValue: 13 },
  { key: 'height', label: '草簇大小', type: 'number', min: .55, max: 1.5, step: .05, defaultValue: 1 },
  { key: 'density', label: '草簇密度 · %', type: 'number', min: 0, max: 100, step: 5, defaultValue: 85 },
  { key: 'mip', label: '地表颜色 Mipmap', type: 'boolean', defaultValue: true },
  { key: 'bias', label: '颜色 Mip 偏移', type: 'number', min: -3, max: 3, step: .1, defaultValue: 0 },
  { key: 'lod', label: '草簇优化', type: 'select', defaultValue: 2,
    options: ['全量绘制', '仅视锥裁剪', '视锥裁剪 + 渐进 LOD'].map((label, value) => ({label, value})) },
  { key: 'reach', label: 'LOD 距离倍率', type: 'number', min: .5, max: 2, step: .05, defaultValue: .8 },
  { key: 'wind', label: '微风强度', type: 'number', min: 0, max: 1.5, step: .05, defaultValue: .6 },
  { key: 'flowers', label: '点缀野花', type: 'boolean', defaultValue: false },
];

const budgets = {low: 24000, medium: 42000, high: 64000};

export function createRoundTuftGrassRuntime(): TechniqueRuntime {
  const lod = tuftGeometry(budgets.high);
  return createMeadowRuntime({
    id: 'foliage/round-tuft-grass', controls, budgets, lod, vert, frag,
    groundOnlyView: 1,
    grassSwitches: {curvedDepth: 'CURVED_DEPTH'},
    textures: field => ({uPaint: groundPaint(field), uMasks: tuftMasks()}),
    describe(stats, submitted, budget, view) {
      stats.note = `草簇提交 ${submitted} / ${budget} 簇 · ${2 * submitted} 三角形`;
      const hint = [
        '', '仅显示坡面。切回最终画面，观察草簇如何延续脚下的色块。',
        '青、黄、粉、蓝分别对应 RGBA 四张遮罩。降低密度可查看单簇形状。',
        '蓝色为原图，绿色约为第 2 级，橙色为第 4 级及以上。关闭 Mipmap 可锁定原图。',
        '绿色为全密度，黄色为渐进减密，红色为远景保留层。提交数包含过渡中的草簇。',
      ][view];
      stats.diagnostic = hint ? {title: stats.note, hint} : undefined;
    },
  });
}
