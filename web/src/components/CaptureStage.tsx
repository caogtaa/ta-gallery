import React from 'react';
import { CompareEngine } from '@shared/harness/compare-engine';
import { DEFAULT_CONSTRAINTS, SCENE_DEFAULT_LIGHTING } from '@shared/harness/constraints';
import type { CatalogTechnique } from '@shared/types/technique';
import { loadTechniqueFactory } from '../registry/demos';
import { scenePresetFor } from '../utils/scene';

/**
 * Headless-friendly full-bleed stage used by `scripts/capture-shots.ts`.
 * Renders a single technique with no chrome so a screenshot is just pixels.
 */
export function CaptureStage({ tech }: { tech: CatalogTechnique }) {
  const hostRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;

    const scene = tech.demo.scene;
    const constraints = { ...DEFAULT_CONSTRAINTS, ...(SCENE_DEFAULT_LIGHTING[scene] ?? {}) };
    const engine = new CompareEngine(host, constraints);
    engine.setCameraPreset(scenePresetFor(scene, tech.id), true);
    engine.setLayoutMode('single');

    loadTechniqueFactory(tech.id).then((factory) => {
      if (cancelled) return;
      const runtime = factory ? factory() : null;
      engine.setRuntimes(runtime, null);
      document.body.dataset.demoReady = runtime ? '1' : '0';
    });

    return () => {
      cancelled = true;
      delete document.body.dataset.demoReady;
      engine.dispose();
    };
  }, [tech]);

  return (
    <div className="fixed inset-0 bg-[#17150f]">
      <div ref={hostRef} data-capture-canvas className="h-full w-full" />
    </div>
  );
}
