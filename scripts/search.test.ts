import assert from 'node:assert/strict';
import { test } from 'node:test';
import catalog from '../agent/index.json';
import { searchById, searchGallery } from '../web/src/utils/search.ts';

const ids = (query: string) => searchGallery(query).map(r => r.entry.id);

test('all fields, techniques and parent links resolve', () => {
  for (const item of [...catalog.categories, ...catalog.techniques]) {
    assert.ok(searchById.has(item.id), item.id);
  }
  for (const entry of searchById.values()) {
    if ('parent' in entry && entry.parent) assert.ok(searchById.has(entry.parent), entry.id);
    if (entry.kind === 'external') assert.equal(new URL(entry.url).protocol, 'https:');
  }
});

test('bilingual aliases, punctuation, partial phrases and typos', () => {
  assert.equal(ids('水墨风')[0], 'npr/ink-wash');
  assert.equal(ids('ink wash')[0], 'npr/ink-wash');
  assert.equal(ids('6.3 Astra Remake')[0], 'foliage/pixel-art-grass-astra');
  for (const version of ['pixel-art-grass', 'pixel-art-grass-astra']) {
    assert.ok(ids('像素草').includes('foliage/' + version));
  }
  assert.equal(ids('下雨')[0], 'rain');
  assert.equal(ids('GPU Instancing 雨丝')[0], 'rain/streak-splash');
  assert.equal(ids('平面反射 涟漪')[0], 'rain/wet-pavement');
  assert.equal(ids('屏幕空间 像素雨')[0], 'rain/pixel-rain');
  assert.equal(ids('落地水花')[0], 'rain/streak-splash');
  assert.equal(ids('雨滴涟漪')[0], 'rain/wet-pavement');
  assert.equal(ids('pixel art rain')[0], 'rain/pixel-rain');
  assert.equal(ids('植被')[0], 'foliage');
  assert.equal(ids('HPWater')[0], 'water/tidal-shallows');
  assert.equal(ids('浅水方程1.6')[0], 'water/tidal-shallows');
  assert.equal(ids('水波纹')[0], 'water/shallow-water-ripples');
  assert.equal(ids('星布谷地')[0], 'foliage/round-tuft-grass');
  assert.equal(ids('雷扫描')[0], 'shader01/radar-scan');
  assert.equal(ids('ＵＶ rotation 雷达')[0], 'shader01/radar-scan');
  assert.ok(ids('disslove').includes('shader01/burn-dissolve'));
  assert.ok(!ids('草地').includes('foliage/masked-leaf-tree'));
  assert.deepEqual(ids('   '), []);
  assert.deepEqual(ids('nothing-to-match-here'), []);
});

test('preserves separate destinations for a shared effect and the external directory', () => {
  const matches = ids('溶解');
  assert.ok(matches.includes('vfx-decals/dissolve-burn-edge'));
  assert.ok(matches.includes('shader01/burn-dissolve'));
  assert.equal(ids('hkz404')[0], 'shader01');
  const radar = searchById.get('shader01/radar-scan');
  assert.ok(radar?.kind === 'external');
  assert.equal(radar.url, 'https://shader01.hkz404.com/lessons/radar-scan/');
});

test('Sumzap techniques resolve by method and effect',()=>{
  assert.equal(ids('sumzap').length,7);
  for(const [term,id] of [['角色淋雨','rain/character-rain'],['尼龙','npr/nylon-weave'],['领域展开','vfx-decals/domain-blend'],['SH 探针 昼夜','gi-reflections/probe-cycle']]){
    assert.equal(ids(term)[0],id);
  }
});
