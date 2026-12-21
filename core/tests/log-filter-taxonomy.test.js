const test = require('node:test');
const assert = require('node:assert/strict');
const { createRuntimeState } = require('../dist/runtime/runtime-state');
const taxonomy = require('../dist/runtime/log-taxonomy');
const { inferLogLevel } = require('../dist/utils/utils');

function makeState(logs) {
    const state = createRuntimeState({ store: { getConfigSnapshot: () => ({ automation: {} }) } });
    state.globalLogs.push(...logs);
    return state;
}

function entry(over = {}) {
    return {
        time: '2026-12-21 10:00:00', ts: 1, tag: '农场', msg: 'm',
        meta: { module: 'farm', event: '农场循环', level: 'info' },
        ...over,
    };
}

test('等级筛选统一读 meta.level（前后端同源），不再依赖 isWarn 双轨', () => {
    const state = makeState([
        entry({ ts: 1, meta: { module: 'farm', event: '农场循环', level: 'success' } }),
        entry({ ts: 2, meta: { module: 'farm', event: '施肥', level: 'warn' } }),
        entry({ ts: 3, meta: { module: 'farm', event: '收获作物', level: 'error' } }),
        entry({ ts: 4, meta: { module: 'farm', event: '种植种子', level: 'info' } }),
    ]);
    assert.equal(state.filterLogs(state.globalLogs, { level: 'warn' }).length, 1);
    assert.equal(state.filterLogs(state.globalLogs, { level: 'error' })[0].meta.event, '收获作物');
    assert.equal(state.filterLogs(state.globalLogs, { level: 'success,info' }).length, 2);
});

test('旧日志缺 meta.level 时按 result 兜底：skip 判 warn（修「选警告查不到」）', () => {
    const state = makeState([
        entry({ ts: 1, isWarn: false, meta: { module: 'farm', event: '跳过', result: 'skip' } }),
        entry({ ts: 2, isWarn: true, meta: { module: 'farm', event: '告警', result: 'ok' } }),
        entry({ ts: 3, meta: { module: 'farm', event: '失败', result: 'error' } }),
        entry({ ts: 4, meta: { module: 'farm', event: '成功', result: 'success' } }),
    ]);
    const warn = state.filterLogs(state.globalLogs, { level: 'warn' });
    assert.deepEqual(warn.map(l => l.meta.event), ['跳过', '告警']);
    assert.equal(state.filterLogs(state.globalLogs, { level: 'error' })[0].meta.event, '失败');
    assert.equal(state.filterLogs(state.globalLogs, { level: 'success' })[0].meta.event, '成功');
});

test('event 英文旧名归一化后能命中源码实际发出的中文 event', () => {
    const state = makeState([
        entry({ ts: 1, meta: { module: 'farm', event: '农场循环' } }),
        entry({ ts: 2, meta: { module: 'farm', event: '收获作物' } }),
    ]);
    assert.equal(state.filterLogs(state.globalLogs, { event: 'farm_cycle' })[0].meta.event, '农场循环');
    assert.equal(state.filterLogs(state.globalLogs, { event: 'harvest_crop' })[0].meta.event, '收获作物');
    // 中文原值与 ranch_* 英文原值都不受影响
    assert.equal(state.filterLogs(state.globalLogs, { event: '农场循环' }).length, 1);
    assert.equal(taxonomy.normalizeEventValue('ranch_automation'), 'ranch_automation');
});

test('event 支持逗号分隔多选', () => {
    const state = makeState([
        entry({ ts: 1, meta: { module: 'farm', event: '农场循环' } }),
        entry({ ts: 2, meta: { module: 'ranch', event: 'ranch_feed' } }),
        entry({ ts: 3, meta: { module: 'activity', event: '琼酿换万金自动' } }),
    ]);
    const out = state.filterLogs(state.globalLogs, { event: '农场循环,ranch_feed' });
    assert.equal(out.length, 2);
});

test('module 过滤覆盖源码全部真实模块，且 meta.module 为空时按 tag 兜底', () => {
    const mods = ['farm', 'ranch', 'friend', 'warehouse', 'task', 'system', 'activity',
        'close-friend', 'shop', 'mall', 'dog', 'scheduler'];
    const logs = mods.map((m, i) => entry({ ts: i + 1, meta: { module: m, event: 'e' } }));
    logs.push(entry({ ts: 99, tag: '密友', meta: {} }));
    const state = makeState(logs);
    for (const m of mods) {
        const out = state.filterLogs(state.globalLogs, { module: m });
        // close-friend 额外含一条 tag='密友' 且 meta.module 为空的兜底日志
        assert.equal(out.length, m === 'close-friend' ? 2 : 1, `${m} 应能单独筛出`);
    }
    assert.equal(state.filterLogs(state.globalLogs, { module: 'close-friend' }).length, 2);
});

test('getLogFilterFacets 从内存日志聚合真实分布，带中文 label', () => {
    const state = makeState([
        entry({ ts: 1, meta: { module: 'activity', event: '琼酿换万金自动', level: 'success' } }),
        entry({ ts: 2, meta: { module: 'activity', event: '琼酿换万金自动', level: 'warn' } }),
        entry({ ts: 3, meta: { module: 'farm', event: '农场循环', level: 'info' } }),
    ]);
    const facets = state.getLogFilterFacets();
    assert.equal(facets.modules[0].value, 'activity');
    assert.equal(facets.modules[0].label, '活动');
    assert.equal(facets.modules[0].count, 2);
    assert.equal(facets.events.find(e => e.value === '琼酿换万金自动').count, 2);
    assert.ok(facets.levels.find(l => l.value === 'warn'));
});

test('utils.inferLogLevel（记录端）与 taxonomy.inferEntryLevel（查询端）规则一致', () => {
    const cases = [
        [{ result: 'ok' }, false, '', 'success'],
        [{ result: 'skip' }, false, '', 'warn'],
        [{ result: 'skipped' }, false, '', 'warn'],
        [{ result: 'error' }, false, '', 'error'],
        [{ result: 'failed' }, false, '', 'error'],
        [{}, true, '', 'warn'],
        [{}, false, '错误', 'error'],
        [{ result: 'trigger_check' }, false, '', 'info'],
    ];
    for (const [meta, isWarn, tag, expected] of cases) {
        assert.equal(inferLogLevel(meta, isWarn, tag), expected, `utils: ${JSON.stringify(meta)}`);
        assert.equal(taxonomy.inferEntryLevel({ meta, isWarn, tag }), expected, `taxonomy: ${JSON.stringify(meta)}`);
    }
    // 显式 meta.level 优先级最高
    assert.equal(taxonomy.inferEntryLevel({ meta: { level: 'success', result: 'error' } }), 'success');
});

test('API 与 provider 接线完整：facets 路由先于 /api/logs，level 参数已透传', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const read = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');
    const routes = read('core/src/controllers/admin/account-routes.ts');
    const facetsAt = routes.indexOf("app.get('/api/logs/facets'");
    const logsAt = routes.indexOf("app.get('/api/logs'");
    assert.ok(facetsAt > 0, '应注册 /api/logs/facets');
    assert.ok(facetsAt < logsAt, 'facets 必须注册在 /api/logs 之前');
    assert.equal((routes.match(/level: req\.query\.level/g) || []).length, 2, '两个 /api/logs 分支都要透传 level');
    assert.match(read('core/src/runtime/data-provider.ts'), /getLogFilterFacets: \(\)/);
    assert.match(read('core/src/runtime/runtime-engine.ts'), /getLogFilterFacets,/);
    assert.match(read('web/src/stores/status.ts'), /fetchLogFacets/);
    assert.match(read('web/src/components/RunLogPanel.vue'), /level: filter\.level \|\| undefined/);
});
