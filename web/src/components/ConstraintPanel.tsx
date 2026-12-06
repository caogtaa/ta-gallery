import React from 'react';
import { Compass, Footprints, Gauge, Keyboard, Pause, Play, Sliders, Sun, User, Users } from 'lucide-react';
import { CONSTRAINT_PRESETS } from '@shared/harness/constraints';
import type { SceneCameraPreset } from '@shared/harness/compare-engine';
import type {
  GlobalConstraints,
  NavAgentCountOption,
  NavScenarioId,
  NprCharacterSelection,
  NprGaitMode,
  NprLocomotionMode,
  TechniqueControlDef,
} from '@shared/types/technique';

interface ConstraintPanelProps {
  activeScene: SceneCameraPreset;
  constraints: GlobalConstraints;
  onChangeConstraints: (next: GlobalConstraints) => void;
  leftTitle: string;
  leftControls: TechniqueControlDef[];
  leftParams: Record<string, number | boolean | string>;
  onLeftParamChange: (key: string, value: number | boolean | string) => void;
  showRight: boolean;
  rightTitle?: string;
  rightControls?: TechniqueControlDef[];
  rightParams?: Record<string, number | boolean | string>;
  onRightParamChange?: (key: string, value: number | boolean | string) => void;
}

const SHADOW_SIZES: Array<GlobalConstraints['shadowMapSize']> = [256, 512, 1024, 2048];
const QUALITY_TIERS: Array<{ value: GlobalConstraints['qualityTier']; label: string }> = [
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' },
];

function ParamControlList({
  controls,
  params,
  onChange,
}: {
  controls: TechniqueControlDef[];
  params: Record<string, number | boolean | string>;
  onChange: (key: string, value: number | boolean | string) => void;
}) {
  if (controls.length === 0) {
    return <p className="text-xs text-slate-500">当前方案为引擎外链条目，无可调 WebGL 运行参数。</p>;
  }

  return (
    <div className="space-y-3">
      {controls.map((ctrl) => {
        const value = params[ctrl.key] ?? ctrl.defaultValue;
        if (ctrl.type === 'boolean') {
          return (
            <label
              key={ctrl.key}
              className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-800 bg-[#0d0b08] px-2.5 py-2 text-xs text-slate-200"
            >
              <span>{ctrl.label}</span>
              <input
                type="checkbox"
                checked={Boolean(value)}
                onChange={(e) => onChange(ctrl.key, e.target.checked)}
                className="h-4 w-4 accent-cyan-400"
              />
            </label>
          );
        }

        if (ctrl.type === 'select' && ctrl.options) {
          return (
            <div key={ctrl.key} className="space-y-1">
              <div className="text-[11px] font-medium text-slate-400">{ctrl.label}</div>
              <select
                value={String(value)}
                onChange={(e) => onChange(ctrl.key, e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-[#0d0b08] px-2.5 py-1.5 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none"
              >
                {ctrl.options.map((opt) => (
                  <option key={String(opt.value)} value={String(opt.value)}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          );
        }

        const num = Number(value);
        return (
          <div key={ctrl.key} className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-400">{ctrl.label}</span>
              <span className="font-mono text-cyan-300">{Number.isInteger(ctrl.step ?? 1) ? num : num.toFixed(ctrl.step && ctrl.step < 0.01 ? 4 : 2)}</span>
            </div>
            <input
              type="range"
              min={ctrl.min ?? 0}
              max={ctrl.max ?? 1}
              step={ctrl.step ?? 0.05}
              value={num}
              onChange={(e) => onChange(ctrl.key, parseFloat(e.target.value))}
              className="w-full"
            />
          </div>
        );
      })}
    </div>
  );
}

export const ConstraintPanel: React.FC<ConstraintPanelProps> = ({
  activeScene,
  constraints,
  onChangeConstraints,
  leftTitle,
  leftControls,
  leftParams,
  onLeftParamChange,
  showRight,
  rightTitle,
  rightControls = [],
  rightParams = {},
  onRightParamChange,
}) => {
  const [activeParamSide, setActiveParamSide] = React.useState<'left' | 'right'>('left');

  React.useEffect(() => {
    if (!showRight) setActiveParamSide('left');
  }, [showRight]);

  const update = (patch: Partial<GlobalConstraints>) => {
    onChangeConstraints({ ...constraints, ...patch });
  };

  return (
    <aside className="flex h-full flex-col gap-4 overflow-y-auto border-l border-slate-800 bg-[#12100d] p-4">
      {/* NPR Character & Anti-Foot-Sliding Locomotion Controls */}
      {activeScene === 'npr-stage' && (
        <section className="space-y-3 rounded-xl border border-indigo-500/30 bg-[#17150f] p-3.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
              <User className="h-3.5 w-3.5 text-indigo-400" />
              <span>人形角色与移动控制</span>
            </div>
            <span className="font-mono text-[10px] text-indigo-300">Mixamo 共享动作</span>
          </div>

          <div className="space-y-1">
            <div className="text-[11px] font-medium text-slate-400">角色模型（支持按风格选模或锁定同模）</div>
            <select
              value={constraints.nprCharacter}
              onChange={(e) => update({ nprCharacter: e.target.value as NprCharacterSelection })}
              className="w-full rounded-lg border border-slate-700 bg-[#0d0b08] px-2.5 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
            >
              <option value="auto">自动匹配风格推荐模型 (默认)</option>
              <option value="xbot">锁定 Xbot (光滑人偶曲面)</option>
              <option value="michelle">锁定 Michelle (风格化女性)</option>
              <option value="soldier">锁定 Soldier (战术服褶皱硬边)</option>
            </select>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span className="inline-flex items-center gap-1">
                <Footprints className="h-3 w-3 text-cyan-400" />
                <span>平面控制器 (跨步防滑步校准)</span>
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1">
              {(
                [
                  { value: 'patrol', label: '自动来回巡逻' },
                  { value: 'manual', label: 'WASD 手控' },
                ] as Array<{ value: NprLocomotionMode; label: string }>
              ).map((m) => (
                <button
                  key={m.value}
                  onClick={() => update({ nprLocomotion: m.value })}
                  className={`rounded-md py-1.5 text-[11px] font-medium transition ${
                    constraints.nprLocomotion === m.value
                      ? 'bg-indigo-500 font-semibold text-white'
                      : 'bg-[#0d0b08] text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <div className="text-[11px] text-slate-400">动作步态</div>
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  { value: 'walk', label: '行走' },
                  { value: 'run', label: '奔跑' },
                  { value: 'idle', label: '待机' },
                ] as Array<{ value: NprGaitMode; label: string }>
              ).map((g) => (
                <button
                  key={g.value}
                  onClick={() => update({ nprGait: g.value })}
                  className={`rounded-md py-1 text-[11px] font-medium transition ${
                    constraints.nprGait === g.value
                      ? 'bg-cyan-500 font-semibold text-slate-950'
                      : 'bg-[#0d0b08] text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>
          </div>

          {constraints.nprLocomotion === 'manual' && (
            <div className="flex items-center gap-1.5 rounded-lg border border-indigo-500/25 bg-indigo-500/10 px-2.5 py-1.5 text-[11px] text-indigo-200">
              <Keyboard className="h-3.5 w-3.5 shrink-0" />
              <span>使用 WASD / 方向键平面移动，按住 Shift 奔跑</span>
            </div>
          )}
        </section>
      )}

      {/* Navigation & Crowd Avoidance Stress Controls (Synced to Side A & B) */}
      {activeScene === 'nav-arena' && (
        <section className="space-y-3 rounded-xl border border-emerald-500/30 bg-[#141611] p-3.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
              <Compass className="h-3.5 w-3.5 text-emerald-400" />
              <span>导航与避障压测控制台</span>
            </div>
            <span className="font-mono text-[10px] text-emerald-300">同步作用于 A/B</span>
          </div>

          <div className="space-y-1">
            <div className="text-[11px] font-medium text-slate-400">测试场景拓扑</div>
            <div className="grid grid-cols-1 gap-1">
              {(
                [
                  { value: 'chokepoint-clash', label: '狭道对冲 (双阵营穿越中央窄门 + 泥潭)' },
                  { value: 'circle-swap', label: '环形交叉换位 (RVO2 经典极限压力)' },
                  { value: 'swarm-goal', label: '群集追逐单目标 (流场 O(1) 主场)' },
                ] as Array<{ value: NavScenarioId; label: string }>
              ).map((sc) => (
                <button
                  key={sc.value}
                  onClick={() => update({ navScenario: sc.value })}
                  className={`rounded-md px-2.5 py-1.5 text-left text-[11px] font-medium transition ${
                    constraints.navScenario === sc.value
                      ? 'bg-emerald-500 font-semibold text-slate-950'
                      : 'bg-[#0d0b08] text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                  }`}
                >
                  {sc.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="inline-flex items-center gap-1 text-slate-400">
                <Users className="h-3 w-3 text-cyan-400" />
                <span>同屏智能体数量 (CPU 压测规模)</span>
              </span>
              <span className="font-mono font-semibold text-emerald-300">{constraints.navAgentCount}</span>
            </div>
            <div className="grid grid-cols-4 gap-1">
              {([40, 100, 200, 400] as NavAgentCountOption[]).map((cnt) => (
                <button
                  key={cnt}
                  onClick={() => update({ navAgentCount: cnt })}
                  className={`rounded-md py-1 font-mono text-[11px] transition ${
                    constraints.navAgentCount === cnt
                      ? 'bg-cyan-500 font-semibold text-slate-950'
                      : 'bg-[#0d0b08] text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                  }`}
                >
                  {cnt}
                </button>
              ))}
            </div>
          </div>

          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-800 bg-[#0d0b08] px-2.5 py-2 text-xs text-slate-200">
            <span>启用中央窄门动态障碍</span>
            <input
              type="checkbox"
              checked={constraints.navDynamicObstacle}
              onChange={(e) => update({ navDynamicObstacle: e.target.checked })}
              className="h-4 w-4 accent-emerald-400"
            />
          </label>
        </section>
      )}

      {/* Hardware Constraint Simulator */}
      <section className="space-y-3 rounded-xl border border-slate-800/90 bg-[#17150f] p-3.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
            <Gauge className="h-3.5 w-3.5 text-cyan-400" />
            <span>硬件约束模拟器</span>
          </div>
          <span className="text-[10px] text-slate-500">同步作用于对比双侧</span>
        </div>

        {activeScene !== 'npr-stage' && activeScene !== 'post-stage' && activeScene !== 'terrain-ridge' && activeScene !== 'foliage-meadow' && activeScene !== 'nav-arena' && activeScene !== 'water-cove' && activeScene !== 'gi-gallery' && activeScene !== 'sky-vista' && (
          <>
            <div className="grid grid-cols-2 gap-1.5">
              {CONSTRAINT_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  onClick={() => update(preset.patch)}
                  title={preset.description}
                  className="rounded-lg border border-slate-800 bg-[#0d0b08] px-2 py-1.5 text-left text-[11px] font-medium text-slate-300 transition hover:border-cyan-500/40 hover:text-cyan-200"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-400">ShadowMap 分辨率</span>
                <span className="font-mono text-cyan-300">{constraints.shadowMapSize}²</span>
              </div>
              <div className="grid grid-cols-4 gap-1">
                {SHADOW_SIZES.map((sz) => (
                  <button
                    key={sz}
                    onClick={() => update({ shadowMapSize: sz })}
                    className={`rounded-md py-1 font-mono text-[11px] transition ${
                      constraints.shadowMapSize === sz
                        ? 'bg-cyan-500 font-semibold text-slate-950'
                        : 'bg-[#0d0b08] text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                    }`}
                  >
                    {sz}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-400">全局采样质量档</span>
            <span className="font-mono uppercase text-cyan-300">{constraints.qualityTier}</span>
          </div>
          <div className="grid grid-cols-3 gap-1">
            {QUALITY_TIERS.map((t) => (
              <button
                key={t.value}
                onClick={() => update({ qualityTier: t.value })}
                className={`rounded-md py-1 text-[11px] font-medium transition ${
                  constraints.qualityTier === t.value
                    ? 'bg-cyan-500 font-semibold text-slate-950'
                    : 'bg-[#0d0b08] text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Scene Light & Animation Controls */}
      <section className="space-y-3 rounded-xl border border-slate-800/90 bg-[#17150f] p-3.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
          <Sun className="h-3.5 w-3.5 text-amber-400" />
          <span>光源与测试场控制</span>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-400">主光方位角 (Azimuth)</span>
            <span className="font-mono text-amber-300">{constraints.lightAzimuthDeg}°</span>
          </div>
          <input
            type="range"
            min={-180}
            max={180}
            step={1}
            value={constraints.lightAzimuthDeg}
            onChange={(e) => update({ lightAzimuthDeg: Number(e.target.value) })}
            className="w-full"
          />
        </div>

        {activeScene === 'sky-vista' && (
          <div className="grid grid-cols-4 gap-1">
            {[
              { label: '正午', az: 148, el: 48 },
              { label: '黄金时刻', az: 162, el: 11 },
              { label: '日落暮光', az: 164, el: 1 },
              { label: '蓝调星空', az: 168, el: -6 },
            ].map((tod) => (
              <button
                key={tod.label}
                onClick={() => update({ lightAzimuthDeg: tod.az, lightElevationDeg: tod.el })}
                className={`rounded-md py-1 text-[10px] font-medium transition ${
                  Math.abs(constraints.lightElevationDeg - tod.el) <= 1
                    ? 'bg-amber-500 font-semibold text-slate-950'
                    : 'bg-[#0d0b08] text-slate-400 hover:bg-slate-800 hover:text-amber-200'
                }`}
              >
                {tod.label}
              </button>
            ))}
          </div>
        )}

        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-400">主光仰角 (Elevation)</span>
            <span className="font-mono text-amber-300">{constraints.lightElevationDeg}°</span>
          </div>
          <input
            type="range"
            min={activeScene === 'sky-vista' ? -10 : 14}
            max={82}
            step={1}
            value={constraints.lightElevationDeg}
            onChange={(e) => update({ lightElevationDeg: Number(e.target.value) })}
            className="w-full"
          />
        </div>

        <div className="flex gap-2 pt-1">
          <button
            onClick={() => update({ animate: !constraints.animate })}
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-[#0d0b08] py-1.5 text-xs font-medium text-slate-200 transition hover:border-cyan-500/50"
          >
            {constraints.animate ? <Pause className="h-3.5 w-3.5 text-cyan-400" /> : <Play className="h-3.5 w-3.5 text-emerald-400" />}
            {constraints.animate ? '暂停动画' : '播放动画'}
          </button>
          <button
            onClick={() => update({ showWireframe: !constraints.showWireframe })}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              constraints.showWireframe
                ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200'
                : 'border-slate-700 bg-[#0d0b08] text-slate-400 hover:text-slate-200'
            }`}
          >
            线框
          </button>
        </div>
      </section>

      {/* Technique-Specific Parameters */}
      <section className="space-y-3 rounded-xl border border-slate-800/90 bg-[#17150f] p-3.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
          <Sliders className="h-3.5 w-3.5 text-indigo-400" />
          <span>技巧专属参数</span>
        </div>

        {showRight && (
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-[#0d0b08] p-1">
            <button
              onClick={() => setActiveParamSide('left')}
              className={`truncate rounded-md px-2 py-1 text-[11px] font-medium transition ${
                activeParamSide === 'left' ? 'bg-cyan-500/20 text-cyan-200' : 'text-slate-400 hover:text-slate-200'
              }`}
              title={leftTitle}
            >
              A: {leftTitle}
            </button>
            <button
              onClick={() => setActiveParamSide('right')}
              className={`truncate rounded-md px-2 py-1 text-[11px] font-medium transition ${
                activeParamSide === 'right' ? 'bg-indigo-500/20 text-indigo-200' : 'text-slate-400 hover:text-slate-200'
              }`}
              title={rightTitle}
            >
              B: {rightTitle}
            </button>
          </div>
        )}

        {activeParamSide === 'left' || !showRight ? (
          <ParamControlList controls={leftControls} params={leftParams} onChange={onLeftParamChange} />
        ) : (
          <ParamControlList
            controls={rightControls}
            params={rightParams}
            onChange={(k, v) => onRightParamChange?.(k, v)}
          />
        )}
      </section>
    </aside>
  );
};
