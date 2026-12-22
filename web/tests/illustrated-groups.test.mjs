import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  groupIllustrated,
  illustratedCompletion,
  layerOf,
  rarityFromSort,
  rarityOf,
  searchIllustrated,
} from '../src/utils/illustrated.ts'

const read = relative => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8')

const CONFIG_ROOT = new URL('../../core/src/gameConfig/', import.meta.url)
const illustratedConfig = JSON.parse(readFileSync(new URL('Illustrated.json', CONFIG_ROOT), 'utf8'))
const itemInfo = JSON.parse(readFileSync(new URL('ItemInfo.json', CONFIG_ROOT), 'utf8'))
const itemMap = new Map(itemInfo.map(row => [String(row.id), row]))

const view = read('../src/views/Illustrated.vue')
const panel = read('../src/components/IllustratedPanel.vue')
const toolbar = read('../src/components/illustrated/BookToolbar.vue')
const tile = read('../src/components/illustrated/BookTile.vue')

test('sort 高位就是品质档，与官方 ItemInfo.rarity 逐条一致', () => {
  // 普通图鉴：sort=1xxxx→普通、2xxxx→稀有、3xxxx→珍品、4xxxx→天工
  const buckets = new Map()
  for (const row of illustratedConfig.filter(entry => entry.illustrated_type === '普通图鉴')) {
    const rarity = itemMap.get(String(row.param))?.rarity
    const bucket = rarityFromSort(row.sort)
    assert.equal(bucket, rarity, `sort=${row.sort} param=${row.param} 推出的品质与 ItemInfo.rarity 不符`)
    buckets.set(bucket, (buckets.get(bucket) || 0) + 1)
  }
  assert.equal([...buckets.keys()].sort().join(','), '1,2,3,4')
  assert.equal([...buckets.values()].reduce((a, b) => a + b, 0), 235)
})

test('层级分组只认协议下发的 layer，不用 sort 反推', () => {
  // sort 的十位段在第 33→34 层之间断了一次：按十位段反推会把条目分到错误层级。
  const crop = illustratedConfig.filter(entry => entry.illustrated_type === '普通图鉴')
  const layerBySort = new Map(crop.map(row => [row.sort, itemMap.get(String(row.param))?.layer]))
  const segments = new Map()
  for (const [sort, layer] of layerBySort) {
    if (!layer)
      continue
    const segment = Math.floor((sort % 100) / 10)
    if (!segments.has(segment))
      segments.set(segment, new Set())
    segments.get(segment).add(layer)
  }
  const ambiguous = [...segments.entries()].filter(([, layers]) => layers.size > 1)
  assert.ok(ambiguous.length > 0, '若 sort 段与层级严格一一对应，则反推才是安全的')

  assert.equal(layerBySort.get(10331), 33)
  assert.equal(layerBySort.get(10335), 34)
  assert.equal(Math.floor((10331 % 100) / 10), Math.floor((10335 % 100) / 10))

  assert.equal(layerOf({ seedId: 1, name: 'a', unlocked: true, progress: 1, cropCategory: 34, sort: 10335 }), 34)
  assert.equal(layerOf({ seedId: 1, name: 'a', unlocked: true, progress: 1, sort: 10335 }), 0)
  assert.equal(layerOf({ seedId: 1, name: 'a', unlocked: true, progress: 1, cropCategory: 0, sort: 10011 }), 0)
})

test('超变图鉴的装扮与活动果实推不出品质档，归入其他而不是丢掉', () => {
  const loose = illustratedConfig.filter(entry => entry.illustrated_type === '超变图鉴' && rarityFromSort(entry.sort) === 0)
  assert.ok(loose.length > 0, '超变图鉴里应有 sort<10000 的装扮/活动果实')
  const groups = groupIllustrated(loose.map(entry => ({
    seedId: entry.param,
    name: 'x',
    unlocked: true,
    progress: 0,
    sort: entry.sort,
  })), 'rarity')
  assert.ok(groups.some(group => group.key === 'rarity-loose'), '品质分组的「其他」组必须接住这些条目')
  assert.equal(groups.reduce((sum, group) => sum + group.total, 0), loose.length)
})

test('rarityOf 优先信后端 rarity，缺失时回落到 sort', () => {
  assert.equal(rarityOf({ seedId: 1, name: 'a', unlocked: true, progress: 0, rewardCategory: 3, sort: 10011 }), 3)
  assert.equal(rarityOf({ seedId: 1, name: 'a', unlocked: true, progress: 0, rewardCategory: 0, sort: 30001 }), 3)
  assert.equal(rarityOf({ seedId: 1, name: 'a', unlocked: true, progress: 0, sort: 20001 }), 2)
})

test('分组后条目不丢不重，组内顺序保持传入顺序', () => {
  const items = [
    { seedId: 1, name: '白萝卜', unlocked: true, progress: 10, sort: 10011 },
    { seedId: 2, name: '风信子', unlocked: true, progress: 10, sort: 20001 },
    { seedId: 3, name: '昙花', unlocked: false, progress: 0, sort: 30001 },
    { seedId: 4, name: '爱心果', unlocked: false, progress: 0, sort: 40001 },
  ]
  for (const mode of ['rarity', 'layer', 'status', 'source']) {
    const groups = groupIllustrated(items, mode)
    const flat = groups.flatMap(group => group.items)
    assert.equal(flat.length, items.length, `${mode} 分组丢条目`)
    assert.deepEqual(flat.map(item => item.seedId), items.map(item => item.seedId), `${mode} 分组打乱了顺序`)
    for (const group of groups) {
      assert.equal(group.total, group.items.length)
      assert.equal(group.unlocked, group.items.filter(item => item.unlocked).length)
    }
  }
})

test('品质分组按档位升序，状态分组只出已收录/未收录两组', () => {
  const items = [
    { seedId: 1, name: 'a', unlocked: false, progress: 0, sort: 40001 },
    { seedId: 2, name: 'b', unlocked: true, progress: 1, sort: 10011 },
  ]
  const byRarity = groupIllustrated(items, 'rarity')
  assert.deepEqual(byRarity.map(group => group.key), ['rarity-1', 'rarity-4'])
  assert.deepEqual(byRarity[0].color, '#D2C5AC')
  const byStatus = groupIllustrated(items, 'status')
  assert.deepEqual(byStatus.map(group => group.key), ['unlocked', 'locked'])
})

test('按来源保留超变图鉴原有的三组，未知来源归入其他', () => {
  const items = [
    { seedId: 1, name: 'a', unlocked: true, progress: 1, group: 'activity' },
    { seedId: 2, name: 'b', unlocked: false, progress: 0, group: 'gold' },
    { seedId: 3, name: 'c', unlocked: true, progress: 1, group: 'decoration' },
    { seedId: 4, name: 'd', unlocked: false, progress: 0 },
  ]
  const groups = groupIllustrated(items, 'source')
  assert.deepEqual(groups.map(group => group.key), ['source-gold', 'source-decoration', 'source-activity', 'source-loose'])
  assert.equal(groups[0].unlocked, 0)
  assert.equal(groups[2].title, '活动果实')
})

test('层级分组把推不出层级的条目放进「其他」，不混进「第 0 层」', () => {
  const items = [
    { seedId: 1, name: 'a', unlocked: true, progress: 1, cropCategory: 1 },
    { seedId: 2, name: 'b', unlocked: true, progress: 1, cropCategory: 0, sort: 20001 },
  ]
  const groups = groupIllustrated(items, 'layer')
  assert.deepEqual(groups.map(group => group.key), ['layer-1', 'layer-loose'])
  assert.ok(!groups.some(group => group.title.includes('第 0 层')))
})

test('检索命中名称与编号，编号支持部分匹配', () => {
  const items = [
    { seedId: 20002, name: '白萝卜', unlocked: true, progress: 1 },
    { seedId: 20003, name: '胡萝卜', unlocked: true, progress: 1 },
    { seedId: 41032, name: '琉璃宝荷', unlocked: false, progress: 0 },
  ]
  assert.equal(searchIllustrated(items, '萝卜').length, 2)
  assert.equal(searchIllustrated(items, '琉璃').length, 1)
  assert.equal(searchIllustrated(items, '2000').length, 2)
  assert.equal(searchIllustrated(items, '').length, 3)
  assert.equal(searchIllustrated(items, '  ').length, 3)
  assert.equal(searchIllustrated(items, '不存在').length, 0)
})

test('收录进度百分比按条目总数算', () => {
  const items = [
    { seedId: 1, name: 'a', unlocked: true, progress: 1 },
    { seedId: 2, name: 'b', unlocked: false, progress: 0 },
    { seedId: 3, name: 'c', unlocked: true, progress: 1 },
    { seedId: 4, name: 'd', unlocked: false, progress: 0 },
  ]
  assert.deepEqual(illustratedCompletion(items), { unlocked: 2, total: 4, percent: 50 })
  assert.deepEqual(illustratedCompletion([]), { unlocked: 0, total: 0, percent: 0 })
})

test('图鉴面板接入分组与检索，组头带已收录计数与品质色', () => {
  assert.match(panel, /import \{[\s\S]*groupIllustrated,[\s\S]*illustratedCompletion,[\s\S]*searchIllustrated[\s\S]*\} from '@\/utils\/illustrated'/)
  assert.match(panel, /const searched = computed\(\(\) => searchIllustrated\(items\.value, query\.value\)\)/)
  assert.match(panel, /groupIllustrated\(searched\.value\.filter\(matches\), groupMode\.value\)/)
  assert.match(panel, /function sectionCount\(section: \{ unlocked: number, total: number \}\)/)
  assert.match(panel, /:count="sectionCount\(section\)"/)
  assert.match(panel, /:accent="section\.color \|\|/)
  assert.match(panel, /:caption="`已收藏 \$\{completion\.unlocked\} \/ \$\{completion\.total\}（\$\{completion\.percent\}%）`"/)
  assert.match(panel, /:placeholder="isMutant \? '搜索果实 \/ 编号' : '搜索作物 \/ 编号'"/)
})

test('分组方式控件只挂在图鉴工具栏，藏品册等页签不受影响', () => {
  assert.match(panel, /v-model:group="groupMode"/)
  assert.match(panel, /:groups="groupOptions"/)
  assert.match(panel, /groupMode\.value === 'source'\)/)
  assert.match(toolbar, /const group = defineModel<string>\('group'\)/)
  assert.match(toolbar, /<div v-if="groups\?\.length" class="book-toolbar__chips book-toolbar__groups"/)
  // 本地图鉴外壳按页签分发，藏品与变异宝典走各自独立组件，不会拿到分组控件。
  assert.match(view, /<IllustratedPanel v-else :book-type="currentTab" \/>/)
  assert.match(view, /<CollectionsPanel v-if="currentTab === 'collection'" \/>/)
  assert.doesNotMatch(view, /groupOptions|groupIllustrated/)
})

test('本地图鉴卡片不重复渲染收录奖励', () => {
  // 上游修复的是 IllustratedItemCard 奖励行 + unlockHint 双渲染；
  // 本地 BookTile 只有名称 + 一行 meta，天然不会出现两遍奖励。
  const template = tile.slice(tile.indexOf('<template>')).replace(/<!--[\s\S]*?-->/g, '')
  assert.equal((template.match(/收录奖励/g) || []).length, 0)
  assert.ok((template.match(/book-tile__meta/g) || []).length >= 1)
  assert.doesNotMatch(panel, /收录奖励 \$\{item\.reward\.name\}/)
})
