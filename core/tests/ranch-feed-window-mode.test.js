const assert = require('node:assert/strict');
const test = require('node:test');

const { migrateLegacyFeedStage } = require('../dist/config/ranch-automation');
const store = require('../dist/models/store');

const ACCOUNT_ID = '__test_ranch_window_mode__';

test('窗口口径迁移不再改写 stage_ratio：stage_within / stage_after 都保留用户选择', () => {
    // 曾经这里把 stage_ratio 无条件改回 minutes，导致面板选了「按阶段时长占比」保存后
    // 读配置又被改回去，界面永远显示「固定分钟数」。
    assert.deepEqual(migrateLegacyFeedStage({
        ranch_feed_normal_stage: 'stage_within',
        ranch_feed_normal_window_mode: 'stage_ratio',
        ranch_feed_normal_window_percent: 50,
    }), {});
    assert.deepEqual(migrateLegacyFeedStage({
        ranch_feed_organic_stage: 'stage_after',
        ranch_feed_organic_window_mode: 'stage_ratio',
        ranch_feed_organic_window_percent: 100,
    }), {});
    assert.deepEqual(migrateLegacyFeedStage({
        ranch_feed_normal_stage: 'stage_within',
        ranch_feed_normal_window_mode: 'minutes',
    }), {});
});

test('更老的固定时机仍并到主口径', () => {
    assert.deepEqual(migrateLegacyFeedStage({ ranch_feed_normal_stage: 'to_production' }), {
        ranch_feed_normal_stage: 'stage_within',
        ranch_feed_normal_goal_stage: 3,
        ranch_feed_normal_window_mode: 'minutes',
        ranch_feed_normal_window_minutes: 1440,
    });
    assert.deepEqual(migrateLegacyFeedStage({ ranch_feed_organic_stage: 'near_harvest' }), {
        ranch_feed_organic_stage: 'stage_within',
        ranch_feed_organic_goal_stage: 5,
        ranch_feed_organic_window_mode: 'minutes',
        ranch_feed_organic_window_minutes: 10,
    });
});

test('保存「按阶段时长占比」后读回仍是占比，不回退固定分钟', () => {
    // persist:false：只测内存快照，不写 core/data/account-configs。
    const saved = store.applyConfigSnapshot({
        automation: {
            ranch_feed_normal_stage: 'stage_within',
            ranch_feed_normal_goal_stage: 5,
            ranch_feed_normal_window_mode: 'stage_ratio',
            ranch_feed_normal_window_percent: 37.5,
            ranch_feed_organic_stage: 'stage_after',
            ranch_feed_organic_goal_stage: 3,
            ranch_feed_organic_window_mode: 'stage_ratio',
            ranch_feed_organic_window_percent: 3 / 8 * 100,
        },
    }, { accountId: ACCOUNT_ID, persist: false });

    const automation = store.getAutomation(ACCOUNT_ID);
    assert.equal(saved.automation.ranch_feed_normal_window_mode, 'stage_ratio');
    assert.equal(automation.ranch_feed_normal_window_mode, 'stage_ratio');
    assert.equal(automation.ranch_feed_normal_window_percent, 37.5);
    assert.equal(automation.ranch_feed_normal_stage, 'stage_within');
    // stage_after + 占比也是面板允许的组合，读回不能被迁成 stage_within + minutes
    assert.equal(automation.ranch_feed_organic_window_mode, 'stage_ratio');
    assert.equal(automation.ranch_feed_organic_stage, 'stage_after');
    assert.equal(automation.ranch_feed_organic_window_percent, 37.5);
});
