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
import { useI18n } from '../i18n';

interface ConstraintPanelProps {
  onLoadPortrait?: (files: File[]) => void;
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

function ParamControlList({
  controls,
  params,
  onChange,
}: {
  controls: TechniqueControlDef[];
  params: Record<string, number | boolean | string>;
  onChange: (key: string, value: number | boolean | string) => void;
}) {
  const { t } = useI18n();
  if (controls.length === 0) {
    return <p className="text-xs text-slate-500">{t('panel.noParams')}</p>;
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
  onLoadPortrait,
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
  const { t, lang } = useI18n();
  const [activeParamSide, setActiveParamSide] = React.useState<'left' | 'right'>('left');

  React.useEffect(() => {
    if (!showRight) setActiveParamSide('left');
  }, [showRight]);

  const update = (patch: Partial<GlobalConstraints>) => {
    onChangeConstraints({ ...constraints, ...patch });
  };

  const qualityTiers: Array<{ value: GlobalConstraints['qualityTier']; label: string }> = [
    { value: 'low', label: t('quality.low') },
    { value: 'medium', label: t('quality.medium') },
    { value: 'high', label: t('quality.high') },
  ];

  const locomotionOptions: Array<{ value: NprLocomotionMode; label: string }> = [
    { value: 'patrol', label: t('npr.patrol') },
    { value: 'manual', label: t('npr.manual') },
  ];

  const gaitOptions: Array<{ value: NprGaitMode; label: string }> = [
    { value: 'walk', label: t('npr.walk') },
    { value: 'run', label: t('npr.run') },
    { value: 'idle', label: t('npr.idle') },
  ];

  const scenarioOptions: Array<{ value: NavScenarioId; label: string }> = [
    { value: 'chokepoint-clash', label: t('nav.chokepoint') },
    { value: 'circle-swap', label: t('nav.circle') },
    { value: 'swarm-goal', label: t('nav.swarm') },
  ];

  return (
    <aside className={`flex h-full flex-col gap-4 overflow-y-auto border-l border-slate-800 bg-[#12100d] p-4 ${
      onLoadPortrait || activeScene === 'fog-basin' || activeScene === 'open-ocean' || activeScene === 'ink-landscape' || activeScene === 'pixel-ruins' || activeScene === 'pixel-campfire' || activeScene === 'force-field-fire' || activeScene === 'contour-ripples' || activeScene === 'voxel-particles' || activeScene === 'black-hole' || activeScene === 'sakura-paint' || activeScene === 'jfa-water' || activeScene === 'vat-legion' || activeScene === 'rain-glass' || activeScene === 'nimbus-cloud' || activeScene === 'biolum-bay' || activeScene === 'tarot-card' || activeScene === 'ice-glass-lab' || activeScene === 'skin-hair-studio' || activeScene === 'silk-cocoon' || activeScene === 'splat-relight' || activeScene === 'thin-film-chrome' || activeScene === 'print-studio' || activeScene === 'wet-foam' || activeScene === 'groom-fur' ? 'lg:max-h-[clamp(600px,100dvh-56px,900px)]' : ''
    }`}>
      {onLoadPortrait && (
        <section className="space-y-2 rounded-xl border border-slate-800 bg-[#17150f] p-3 text-xs">
          <div className="flex items-center justify-between">
            <strong className="text-slate-200">{lang === 'en' ? 'Hayakawa Aoi' : '早川葵'}</strong>
            <a href="https://booth.pm/en/items/5405703" target="_blank" rel="noopener noreferrer" className="text-cyan-300 underline underline-offset-2">
              {lang === 'en' ? 'Free on BOOTH ↗' : 'BOOTH 免费下载 ↗'}
            </a>
          </div>
          <label className="block cursor-pointer rounded-md border border-slate-700 px-2 py-1.5 text-center text-slate-200 hover:border-cyan-500">
            {lang === 'en' ? 'Choose unpacked model folder' : '导入已解包的模型文件夹'}
            <input type="file" className="sr-only" multiple {...{webkitdirectory:''}} onChange={e=>{
              if (e.target.files?.length) onLoadPortrait(Array.from(e.target.files));
              e.target.value='';
            }}/>
          </label>
          <p className="text-[10px] text-slate-400">{lang === 'en' ? 'FBX + textures · Local only' : 'FBX 与贴图仅在本地读取'} · © 2024 WARPSTORE</p>
        </section>
      )}
      {/* NPR Character & Anti-Foot-Sliding Locomotion Controls */}
      {(activeScene === 'npr-stage' || activeScene === 'npr-portrait') && (
        <section className="space-y-3 rounded-xl border border-indigo-500/30 bg-[#17150f] p-3.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
              <User className="h-3.5 w-3.5 text-indigo-400" />
              <span>{t('npr.title')}</span>
            </div>
            <span className="font-mono text-[10px] text-indigo-300">{t('npr.mixamo')}</span>
          </div>

          {activeScene === 'npr-stage' ? <div className="space-y-1">
            <div className="text-[11px] font-medium text-slate-400">{t('npr.model')}</div>
            <select
              value={constraints.nprCharacter}
              onChange={(e) => update({ nprCharacter: e.target.value as NprCharacterSelection })}
              className="w-full rounded-lg border border-slate-700 bg-[#0d0b08] px-2.5 py-1.5 text-xs text-slate-100 focus:border-indigo-500 focus:outline-none"
            >
              <option value="auto">{t('npr.auto')}</option>
              <option value="xbot">{t('npr.xbot')}</option>
              <option value="michelle">{t('npr.michelle')}</option>
              <option value="soldier">{t('npr.soldier')}</option>
            </select>
          </div> : <div className="text-[11px] text-slate-400">{lang === 'en' ? 'For the locally loaded Aoi model' : '动作仅适用于本地加载的早川葵'}</div>}

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span className="inline-flex items-center gap-1">
                <Footprints className="h-3 w-3 text-cyan-400" />
                <span>{t('npr.locomotion')}</span>
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1">
              {locomotionOptions.map((m) => (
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
            <div className="text-[11px] text-slate-400">{t('npr.gait')}</div>
            <div className="grid grid-cols-3 gap-1">
              {gaitOptions.map((g) => (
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
              <span>{t('npr.wasd')}</span>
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
              <span>{t('nav.title')}</span>
            </div>
            <span className="font-mono text-[10px] text-emerald-300">{t('nav.sync')}</span>
          </div>

          <div className="space-y-1">
            <div className="text-[11px] font-medium text-slate-400">{t('nav.topology')}</div>
            <div className="grid grid-cols-1 gap-1">
              {scenarioOptions.map((sc) => (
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
                <span>{t('nav.agentCount')}</span>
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
            <span>{t('nav.dynamicObstacle')}</span>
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
            <span>{t('hw.title')}</span>
          </div>
          <span className="text-[10px] text-slate-500">{t('hw.sync')}</span>
        </div>

        {activeScene !== 'npr-stage' && activeScene !== 'ink-landscape' && activeScene !== 'post-stage' && activeScene !== 'terrain-ridge' && activeScene !== 'foliage-meadow' && activeScene !== 'groom-fur' && activeScene !== 'foliage-tree' && activeScene !== 'nav-arena' && activeScene !== 'water-cove' && activeScene !== 'wet-foam' && activeScene !== 'tidal-shallows' && activeScene !== 'open-ocean' && activeScene !== 'gi-gallery' && activeScene !== 'sky-vista' && activeScene !== 'rain-court' && activeScene !== 'vfx-arena' && activeScene !== 'slime-garden' && (
          <>
            <div className="grid grid-cols-2 gap-1.5">
              {CONSTRAINT_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  onClick={() => update(preset.patch)}
                  title={lang === 'en' ? preset.description_en ?? preset.description : preset.description}
                  className="rounded-lg border border-slate-800 bg-[#0d0b08] px-2 py-1.5 text-left text-[11px] font-medium text-slate-300 transition hover:border-cyan-500/40 hover:text-cyan-200"
                >
                  {lang === 'en' ? preset.label_en ?? preset.label : preset.label}
                </button>
              ))}
            </div>

            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-slate-400">{t('hw.shadowRes')}</span>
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
            <span className="text-slate-400">{t('hw.quality')}</span>
            <span className="font-mono uppercase text-cyan-300">{constraints.qualityTier}</span>
          </div>
          <div className="grid grid-cols-3 gap-1">
            {qualityTiers.map((tier) => (
              <button
                key={tier.value}
                onClick={() => update({ qualityTier: tier.value })}
                className={`rounded-md py-1 text-[11px] font-medium transition ${
                  constraints.qualityTier === tier.value
                    ? 'bg-cyan-500 font-semibold text-slate-950'
                    : 'bg-[#0d0b08] text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                }`}
              >
                {tier.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Scene Light & Animation Controls */}
      <section className="space-y-3 rounded-xl border border-slate-800/90 bg-[#17150f] p-3.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
          <Sun className="h-3.5 w-3.5 text-amber-400" />
          <span>{t('light.title')}</span>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-400">{t('light.azimuth')}</span>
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
              { label: t('light.noon'), az: 148, el: 48 },
              { label: t('light.golden'), az: 162, el: 11 },
              { label: t('light.sunset'), az: 164, el: 1 },
              { label: t('light.blue'), az: 168, el: -6 },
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
            <span className="text-slate-400">{t('light.elevation')}</span>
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
            {constraints.animate ? t('light.pause') : t('light.play')}
          </button>
          <button
            onClick={() => update({ showWireframe: !constraints.showWireframe })}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              constraints.showWireframe
                ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200'
                : 'border-slate-700 bg-[#0d0b08] text-slate-400 hover:text-slate-200'
            }`}
          >
            {t('light.wireframe')}
          </button>
        </div>
      </section>

      {/* Technique-Specific Parameters */}
      <section className="space-y-3 rounded-xl border border-slate-800/90 bg-[#17150f] p-3.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-100">
          <Sliders className="h-3.5 w-3.5 text-indigo-400" />
          <span>{t('params.title')}</span>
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
