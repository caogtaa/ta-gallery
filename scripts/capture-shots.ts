/**
 * Capture the still plates used on the gallery homepage from the live demos.
 *
 *   1. pnpm run dev
 *   2. pnpm run shots (optionally --category=rain for a single field and its cover)
 *
 * Chromium is discovered from CHROME_PATH, then the ms-playwright cache, then
 * playwright-core's bundled path. If none exists, install a browser build or
 * point CHROME_PATH at a Chrome/Chromium executable.
 *
 * The dev server must be running; each demo is rendered through `?capture=1`,
 * which mounts a chromeless CompareEngine and sets `body[data-demo-ready]`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import type { CatalogData } from '../shared/types/technique';
import { CATEGORY_COVER_TECH } from '../web/src/utils/curation';
import { slugForTech } from '../web/src/utils/scene';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.TA_URL ?? 'http://localhost:5173';
const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'web/src/generated/catalog.json'), 'utf8')) as CatalogData;

const TECH_DIR = path.join(ROOT, 'web/public/shots/tech');
const COVER_DIR = path.join(ROOT, 'web/public/shots/cover');
fs.mkdirSync(TECH_DIR, { recursive: true });
fs.mkdirSync(COVER_DIR, { recursive: true });

const only = process.argv.find((arg) => arg.startsWith('--tech='))?.slice('--tech='.length);
const field = process.argv.find((arg) => arg.startsWith('--category='))?.slice('--category='.length);
const coversOnly = process.argv.includes('--covers-only');

interface Job {
  id: string;
  out: string;
  width: number;
  height: number;
  settleMs: number;
}

const techJobs = catalog.techniques
  .filter((tech) => tech.demo.mode !== 'external-only')
  .filter((tech) => !field || tech.category === field)
  .filter((tech) => !only || tech.id === only)
  .map<Job>((tech) => ({
    id: tech.id,
    out: path.join(TECH_DIR, `${slugForTech(tech.id)}-800.jpg`),
    width: 800,
    height: 450,
    settleMs: 3200,
  }));

const coverJobs = coversOnly || !only
  ? Object.entries(CATEGORY_COVER_TECH).filter(([category]) => !field || category === field).map<Job>(([category, id]) => ({
      id,
      out: path.join(COVER_DIR, `${category}-1280.jpg`),
      width: 1280,
      height: 720,
      settleMs: 3600,
    }))
  : [];

const jobs = coversOnly ? coverJobs : [...techJobs, ...coverJobs];

if (jobs.length === 0) {
  console.error(`No techniques matched${only ? ` --tech=${only}` : ''}.`);
  process.exit(1);
}

function findChromium(): string | undefined {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;

  const cacheRoot =
    process.platform === 'win32'
      ? path.join(process.env.LOCALAPPDATA ?? '', 'ms-playwright')
      : process.platform === 'darwin'
        ? path.join(process.env.HOME ?? '', 'Library/Caches/ms-playwright')
        : path.join(process.env.HOME ?? '', '.cache/ms-playwright');

  if (fs.existsSync(cacheRoot)) {
    const candidates = fs
      .readdirSync(cacheRoot)
      .filter((entry) => entry.startsWith('chromium-'))
      .sort()
      .reverse()
      .flatMap((entry) => [
        path.join(cacheRoot, entry, 'chrome-win64', 'chrome.exe'),
        path.join(cacheRoot, entry, 'chrome-win', 'chrome.exe'),
        path.join(cacheRoot, entry, 'chrome-linux', 'chrome'),
        path.join(cacheRoot, entry, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
      ]);
    const found = candidates.find((candidate) => fs.existsSync(candidate));
    if (found) return found;
  }

  try {
    const bundled = chromium.executablePath();
    if (bundled && fs.existsSync(bundled)) return bundled;
  } catch {
    // Playwright's matching browser is not installed; fall through.
  }
  return undefined;
}

const browser = await chromium.launch({
  executablePath: findChromium(),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});

let done = 0;
const failures: Array<{ id: string; error: string }> = [];
const queue = [...jobs];

async function run(job: Job) {
  const context = await browser.newContext({
    viewport: { width: job.width, height: job.height },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  try {
    await page.goto(`${BASE}/?capture=1&tech=${encodeURIComponent(job.id)}`, {
      waitUntil: 'domcontentloaded',
      timeout: 60_000,
    });
    const status = await page.waitForFunction(() => {
      const ready = document.body.dataset.demoReady;
      return ready === '1' || ready === 'skip' ? ready : false;
    }, undefined, { timeout: 45_000 });
    if (await status.jsonValue() === 'skip') {
      console.log(`SKIPPED ${job.id}: local assets unavailable, preserving existing shot`);
      return;
    }
    await page.waitForTimeout(job.settleMs);
    await page.locator('[data-capture-canvas] canvas').screenshot({
      path: job.out,
      type: 'jpeg',
      quality: 82,
      animations: 'disabled',
    });
    done += 1;
    console.log(`[${done}/${jobs.length}] ${job.id} -> ${path.relative(ROOT, job.out)}`);
  } catch (error) {
    failures.push({ id: job.id, error: String(error).slice(0, 500) });
    console.error(`FAILED ${job.id}: ${String(error).slice(0, 200)}`);
  } finally {
    await context.close();
  }
}

await Promise.all(
  Array.from({ length: 4 }, async () => {
    while (queue.length > 0) {
      const job = queue.shift();
      if (job) await run(job);
    }
  })
);

await browser.close();

if (failures.length > 0) {
  console.error(`\n${failures.length} capture(s) failed:`);
  for (const failure of failures) console.error(`- ${failure.id}: ${failure.error}`);
  process.exit(1);
}

console.log(`\nCaptured ${done} plates into web/public/shots/.`);
