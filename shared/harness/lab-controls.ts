import type { TechniqueControlDef as Control } from '../types/technique';
export const slider = (
  key: string,
  label: string,
  defaultValue: number,
  min = 0,
  max = 1,
  step = 0.01,
): Control => ({ key, label, defaultValue, type: 'number', min, max, step });
export const toggle = (key: string, label: string, defaultValue = true): Control => ({
  key,
  label,
  type: 'boolean',
  defaultValue,
});
export const menu = (key: string, label: string, options: string[], defaultValue = 0): Control => ({
  key,
  label,
  type: 'select',
  defaultValue: String(defaultValue),
  options: options.map((label, i) => ({ label, value: String(i) })),
});
export function settings(controls: Control[]) {
  const p: Record<string, number | boolean | string> = Object.fromEntries(
    controls.map((c) => [c.key, c.defaultValue]),
  );
  return {
    p,
    api: {
      getControls: () => controls,
      getParams: () => ({ ...p }),
      setParam(key: string, value: number | string | boolean) {
        p[key] = value;
      },
    },
  };
}
export function stats(passes = 1, drawCalls = 1, triangles = 2, activeRtCount = 0, estimatedRtBandwidthMb = 0) {
  return { passes, drawCalls, triangles, activeRtCount, estimatedRtBandwidthMb, shadowMapRes: null };
}
