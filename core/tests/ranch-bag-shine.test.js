const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const state = require('../dist/services/ranch/state');

// 装扮面板（GetRanchDecorPanel）里的条目：未放置的带物品 uid，成色在 colorName/tierName/score。
const decorEntries = [
    { uid: 501, itemId: 2060004, colorId: 1, colorName: '黄金', tier: 2, tierName: '流光', score: 320 },
    { uid: 502, itemId: 2060005, colorId: 5, colorName: '黑晶', tier: 1, tierName: '微光', score: 120 },
    // 已放置的条目没有背包 uid，不该参与关联
    { uid: null, itemId: 2060004, colorId: 3, colorName: '蓝晶', tier: 3, tierName: '耀光', score: 210 },
];

test('背包成体按物品 uid 关联闪耀成色', () => {
    const items = [
        { uid: '501', name: '兔', count: '1' },
        { uid: '502', name: '火鸡', count: '1' },
        { uid: '600', name: '巨大火鸡', count: '1' },
    ];
    state.attachBagShine(items, decorEntries);
    assert.deepEqual(items[0].shine, { colorId: 1, colorName: '黄金', tier: 2, tierName: '流光', score: 320 });
    assert.deepEqual(items[1].shine, { colorId: 5, colorName: '黑晶', tier: 1, tierName: '微光', score: 120 });
    // 装扮面板里没有的普通成体不带 shine 字段，前端据此不渲染成色
    assert.equal('shine' in items[2], false);
});

test('没有成色数据或 uid 对不上时保持原样', () => {
    const plain = [{ uid: '700', name: '兔', count: '1' }];
    assert.deepEqual(state.attachBagShine(plain, []), plain);
    assert.equal('shine' in plain[0], false);
    assert.deepEqual(state.attachBagShine(plain, null), plain);
    // 只有已放置条目（uid 为空）时也不该给任何物品加成色
    state.attachBagShine(plain, [{ uid: 0, colorId: 1, colorName: '黄金', tier: 1, tierName: '微光', score: 100 }]);
    assert.equal('shine' in plain[0], false);
});

test('成色字段缺省时补 0，不产生 NaN', () => {
    const items = [{ uid: '801', name: '兔', count: '1' }];
    state.attachBagShine(items, [{ uid: 801 }]);
    assert.deepEqual(items[0].shine, { colorId: 0, colorName: '', tier: 0, tierName: '', score: 0 });
});

test('背包视图会额外拉一次装扮面板并合并成色', () => {
    const source = fs.readFileSync(path.join(__dirname, '../src/services/ranch/state.ts'), 'utf8');
    assert.match(source, /if \(view === 'bag'\) \{/);
    assert.match(source, /getRanchDecorPanel\(raw\)/);
    assert.match(source, /attachBagShine\(state\.bag, decor\?\.entries\)/);
    // 装扮面板失败不能让背包整体报错
    assert.match(source, /catch \{ \/\* 装扮面板不可用时不影响背包 \*\/ \}/);
});
