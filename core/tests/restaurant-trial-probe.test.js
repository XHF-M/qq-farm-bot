const assert = require('node:assert/strict');
const test = require('node:test');

const {
    TRIAL_ROUND_LIMIT,
    maxTrialsFor,
    learnRequiredCount,
    ingredientCombinations,
    combinationKey,
} = require('../dist/services/restaurant/trial-probe');

// 自动研发试配探测（F-20）：服务端回 1054209「试配食材种类数错误」时，
// 要能从菜谱自己的食材池里按规模、按预算、按已试记录继续探，而不是整组提交一次就放弃。

test('maxTrialsFor：按池子/种类数反推预算，最少 4 次', () => {
    assert.equal(maxTrialsFor(4, 4), 4);          // ceil(4/4)+2 = 3 → 抬到 4
    assert.equal(maxTrialsFor(4, 2), 4);          // ceil(4/2)+2 = 4
    assert.equal(maxTrialsFor(9, 2), 7);          // ceil(9/2)+2 = 7
    assert.equal(maxTrialsFor(10, 1), 12);        // ceil(10/1)+2 = 12
    assert.equal(maxTrialsFor(0, 0), 4);          // 非法输入按 1/1 处理：ceil(1/1)+2 = 3 → 抬到 4
});

test('learnRequiredCount：被 1054209 拒一次就退一格，且不跌破 1', () => {
    assert.equal(learnRequiredCount(4), 3);
    assert.equal(learnRequiredCount(2), 1);
    assert.equal(learnRequiredCount(1), 1);
    assert.equal(learnRequiredCount(0), 1);
});

test('ingredientCombinations：字典序枚举、只用自己的池、池子不够时返回空', () => {
    const pool = ['40001', '40002', '40003'];
    assert.deepEqual(ingredientCombinations(pool, 2), [['40001', '40002'], ['40001', '40003'], ['40002', '40003']]);
    assert.deepEqual(ingredientCombinations(pool, 3), [['40001', '40002', '40003']]);
    assert.deepEqual(ingredientCombinations(pool, 4), [], '凑不出 4 种就不该给组合（否则等于瞎凑）');
    assert.deepEqual(ingredientCombinations(pool, 1).length, 3);
    assert.deepEqual(ingredientCombinations(pool, 0), []);
    assert.deepEqual(ingredientCombinations(pool, 2, 2).length, 2, 'limit 要能限制生成数量');
});

test('ingredientCombinations：去重、丢掉 0/空 id，顺序稳定', () => {
    const pool = ['40002', '40001', '40002', '', '0'];
    assert.deepEqual(ingredientCombinations(pool, 2), [['40002', '40001']]);
    assert.equal(combinationKey(['40002', '40001']), combinationKey(['40001', '40002']), '已试记录与顺序无关');
    assert.equal(TRIAL_ROUND_LIMIT, 8, '单轮上限是 8（原来是 3，一轮组合都探不完）');
});
