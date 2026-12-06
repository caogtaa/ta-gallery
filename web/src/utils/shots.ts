import type { CatalogTechnique } from '@shared/types/technique';
import { slugForTech } from './scene';

const BASE = import.meta.env.BASE_URL;

export function techShot(id: string): string {
  return `${BASE}shots/tech/${slugForTech(id)}-800.jpg`;
}

export function coverShot(categoryId: string): string {
  return `${BASE}shots/cover/${categoryId}-1280.jpg`;
}

export function techOrCoverShot(tech: CatalogTechnique): string {
  return tech.demo.mode === 'external-only' ? coverShot(tech.category) : techShot(tech.id);
}
