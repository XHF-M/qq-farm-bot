const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { ranchCheckIntervalMinutes, ranchCheckIntervalMs, normalizeRanchSetting } = require('../dist/config/ranch-automation');
const store = require('../dist/models/store');

const ACCOUNT_ID = '__test_ranch_check_interval__';

test('巡查间隔在 [下限, 上限] 内随机取整数分钟', () => {
    const auto = { ranch_check_minutes: 5, ranch_check_max_minutes: 20 };
    assert.equal(ranchCheckIntervalMinutes(auto, () => 0), 5, 'random=0 取下限');
    assert.equal(ranchCheckIntervalMinutes(auto, () => 1), 20, 'random=1 不越上限');
    const samples = Array.from({ length: 200 }, () => ranchCheckIntervalMinutes(auto));
    assert.ok(samples.every(v => v >= 5 && v <= 20), `越界样本：${samples.filter(v => v < 5 || v > 20)}`);
    assert.ok(new Set(samples).size > 1, '应该每次随机出不同值，而不是固定一个');
    assert.equal(ranchCheckIntervalMs(auto, () => 0), 5 * 60_000);
});

test('上限缺省或小于下限时按固定间隔（兼容旧配置）', () => {
    assert.equal(ranchCheckIntervalMinutes({ ranch_check_minutes: 5 }, () => 0.99), 5);
    assert.equal(ranchCheckIntervalMinutes({ ranch_check_minutes: 5, ranch_check_max_minutes: 0 }, () => 0.99), 5);
    assert.equal(ranchCheckIntervalMinutes({ ranch_check_minutes: 15, ranch_check_max_minutes: 10 }, () => 0.99), 15);
});

test('间隔夹在 1–60 分钟，异常输入回退默认 5 分钟', () => {
    assert.equal(ranchCheckIntervalMinutes({ ranch_check_minutes: 0, ranch_check_max_minutes: 0 }), 5);
    assert.equal(ranchCheckIntervalMinutes({ ranch_check_minutes: 90, ranch_check_max_minutes: 120 }, () => 1), 60);
    assert.equal(ranchCheckIntervalMinutes({ ranch_check_minutes: 1, ranch_check_max_minutes: 1 }, () => 0.5), 1);
});

test('间隔上限参与配置归一化：1–60 整数，非法值报错', () => {
    assert.equal(normalizeRanchSetting('ranch_check_max_minutes', 20), 20);
    assert.equal(normalizeRanchSetting('ranch_check_max_minutes', '15'), 15);
    assert.throws(() => normalizeRanchSetting('ranch_check_max_minutes', 0), /1–60/);
    assert.throws(() => normalizeRanchSetting('ranch_check_max_minutes', 61), /1–60/);
    assert.throws(() => normalizeRanchSetting('ranch_check_max_minutes', 12.5), /1–60/);
});

test('保存巡查区间后读回一致', () => {
    store.applyConfigSnapshot({
        automation: { ranch_check_minutes: 6, ranch_check_max_minutes: 18 },
    }, { accountId: ACCOUNT_ID, persist: false });
    const automation = store.getAutomation(ACCOUNT_ID);
    assert.equal(automation.ranch_check_minutes, 6);
    assert.equal(automation.ranch_check_max_minutes, 18);
});

test('牧场排期与每日任务复查都走区间随机，不再读固定字段', () => {
    const read = (rel) => fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8');
    const ranch = read('src/services/ranch/automation.ts');
    const daily = read('src/services/ranch/daily.ts');
    assert.match(ranch, /nextCheckAt = cycleStartedAt \+ ranchCheckIntervalMs\(auto\)/);
    assert.match(ranch, /Math\.max\(ranchCheckIntervalMinutes\(auto\), 10\)/);
    assert.doesNotMatch(ranch, /auto\.ranch_check_minutes \* 60_000/);
    assert.match(daily, /const taskCheckMs = \(\) => ranchCheckIntervalMs\(getAutomation\(\)\)/);
    assert.doesNotMatch(daily, /getAutomation\(\)\.ranch_check_minutes \* 60 \* 1000/);
});
