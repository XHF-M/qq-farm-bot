const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { createDataProvider } = require('../dist/runtime/data-provider');
const { createRuntimeState } = require('../dist/runtime/runtime-state');
const {
    createSceneLogStore,
    sceneOfLog,
    safeAccountKey,
    SCENE_LOG_LIMIT,
    SCENE_LOG_MODULES,
} = require('../dist/runtime/scene-log-store');

// F-42：场景日志独立留存（依据上游 21ab0907）。
// 只验存储与接口透传；上游同提交里的「共享侧栏布局」是本仓既定不跟的东西
// （docs/dev-board/upstream-gap.md 第四节），所以这里没有 web 侧断言。

const ROOT = path.resolve(__dirname, '../..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');

const tempDirs = [];
function tempDir() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scene-logs-'));
    tempDirs.push(dir);
    return dir;
}
test.after(() => {
    for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
});

let seq = 0;
// 与 worker-manager 收到 worker 日志后拼出的条目同构：module/event 在 meta 里，accountId/_searchText 由主进程补上。
function workerLog(accountId, meta, msg = `log ${++seq}`) {
    const entry = { time: '2026-12-29 14:00:00', tag: '系统', msg, isWarn: false, meta, accountId, accountName: 'A', ts: 1798525000000 + seq };
    entry._searchText = `${msg} ${entry.tag} ${JSON.stringify(meta)}`.toLowerCase();
    return entry;
}

function createProvider(sceneLogs) {
    const { filterLogs } = createRuntimeState({ store: { getConfigSnapshot: () => ({}), getAutomation: () => ({}), getPreferredSeed: () => 0 } });
    const globalLogs = [];
    const noop = () => undefined;
    const provider = createDataProvider({
        workers: {},
        globalLogs,
        accountLogs: [],
        sceneLogs,
        store: { getAccounts: () => ({ accounts: [{ id: '1' }, { id: '2' }, { id: '10' }] }) },
        getAccounts: () => ({ accounts: [{ id: '1' }, { id: '2' }, { id: '10' }] }),
        callWorkerApi: async () => null,
        buildDefaultStatus: () => ({}),
        normalizeStatusForPanel: (data) => data,
        filterLogs,
        addAccountLog: noop,
        nextConfigRevision: () => 1,
        broadcastConfigToWorkers: noop,
        buildConfigSnapshotForAccount: () => ({}),
        startWorker: () => true,
        stopWorker: noop,
        restartWorker: noop,
    });
    // 模拟 worker-manager：所有账号、所有模块共用 1000 条环形缓冲，同时把日志交给 sceneLogs。
    function ingest(entry) {
        globalLogs.push(entry);
        if (globalLogs.length > 1000) globalLogs.shift();
        if (sceneLogs) sceneLogs.add(entry);
    }
    return { provider, ingest, globalLogs };
}

test('sceneOfLog 按 meta.module 或 event 前缀识别餐厅与牧场日志', () => {
    assert.deepEqual([...SCENE_LOG_MODULES], ['restaurant', 'ranch']);
    assert.equal(sceneOfLog(workerLog('1', { module: 'restaurant', event: 'restaurant_auto' })), 'restaurant');
    assert.equal(sceneOfLog(workerLog('1', { module: 'ranch', event: 'ranch_feed' })), 'ranch');
    // 手工动作只写 event 前缀时也要归到场景。
    assert.equal(sceneOfLog(workerLog('1', { module: 'system', event: 'restaurant_restock' })), 'restaurant');
    assert.equal(sceneOfLog(workerLog('1', { module: 'farm', event: '农场循环' })), '');
    assert.equal(sceneOfLog({ msg: 'x' }), '');
});

test('密集农场日志挤出共用缓冲后，仍能按场景读到餐厅与牧场日志', () => {
    const dir = tempDir();
    const { provider, ingest, globalLogs } = createProvider(createSceneLogStore({ dir }));
    ingest(workerLog('1', { module: 'restaurant', event: 'restaurant_restock' }, '补货 3 份'));
    ingest(workerLog('1', { module: 'ranch', event: 'ranch_feed' }, '喂养 2 只'));
    for (let i = 0; i < 1500; i++) ingest(workerLog('1', { module: 'farm', event: '农场循环' }));

    assert.ok(!globalLogs.some((entry) => entry.msg === '补货 3 份'), '前提：餐厅日志已被共用缓冲挤掉');
    assert.deepEqual(provider.getLogs('1', { scene: 'restaurant', limit: 30 }).map((entry) => entry.msg), ['补货 3 份']);
    assert.deepEqual(provider.getLogs('1', { scene: 'ranch', limit: 30 }).map((entry) => entry.msg), ['喂养 2 只']);
    // 其它账号读不到，未知场景不回退成全量日志。
    assert.deepEqual(provider.getLogs('2', { scene: 'restaurant', limit: 30 }), []);
    assert.deepEqual(provider.getLogs('1', { scene: 'farm', limit: 30 }), []);
    // 不带 scene 的读取保持原行为。
    assert.equal(provider.getLogs('1', { limit: 30 }).length, 30);
    // 没注入 sceneLogs 时按场景读返回空，不炸。
    const bare = createProvider(null);
    assert.deepEqual(bare.provider.getLogs('1', { scene: 'restaurant' }), []);
});

test('场景日志写盘，重启后新实例能读回，并只保留最近 N 条', () => {
    const dir = tempDir();
    const first = createSceneLogStore({ dir, limit: 5 });
    for (let i = 1; i <= 12; i++) first.add(workerLog('1', { module: 'restaurant', event: 'restaurant_auto' }, `巡检 ${i}`));
    first.add(workerLog('2', { module: 'ranch', event: 'ranch_feed' }, '账号 2 喂养'));
    assert.deepEqual(first.list('1', 'restaurant').map((entry) => entry.msg), ['巡检 8', '巡检 9', '巡检 10', '巡检 11', '巡检 12']);

    const restarted = createSceneLogStore({ dir, limit: 5 });
    assert.deepEqual(restarted.list('1', 'restaurant').map((entry) => entry.msg), ['巡检 8', '巡检 9', '巡检 10', '巡检 11', '巡检 12']);
    assert.deepEqual(restarted.list('2', 'ranch').map((entry) => entry.msg), ['账号 2 喂养']);
    const reloaded = restarted.list('1', 'restaurant')[0];
    assert.equal(reloaded.accountId, '1');
    assert.equal(reloaded.meta.event, 'restaurant_auto');
    // 读回的条目要带派生检索文本，面板的 keyword 过滤才对得上。
    assert.equal(typeof reloaded._searchText, 'string');

    // 追加写的文件会定期压缩，不会无限增长；派生字段不落盘。
    const file = fs.readdirSync(dir).find((name) => name.includes('restaurant'));
    const content = fs.readFileSync(path.join(dir, file), 'utf8');
    assert.doesNotMatch(content, /_searchText/, '派生的检索字段不落盘');
    const lines = content.trim().split('\n');
    assert.ok(lines.length <= 10, `文件应压缩到 2N 行以内，实际 ${lines.length}`);
});

test('损坏的行被跳过，非场景日志和缺账号的日志不入库', () => {
    const dir = tempDir();
    const store = createSceneLogStore({ dir });
    store.add(workerLog('1', { module: 'restaurant', event: 'restaurant_auto' }, '正常'));
    store.add(workerLog('1', { module: 'farm' }, '农场'));
    store.add(workerLog('', { module: 'restaurant' }, '无账号'));
    const file = path.join(dir, fs.readdirSync(dir)[0]);
    fs.appendFileSync(file, '{broken json\n');
    assert.equal(fs.readdirSync(dir).length, 1);
    assert.deepEqual(createSceneLogStore({ dir }).list('1', 'restaurant').map((entry) => entry.msg), ['正常']);
});

test('清空账号运行日志时一并清空该账号的场景日志与文件', () => {
    const dir = tempDir();
    const sceneLogs = createSceneLogStore({ dir });
    const { provider, ingest } = createProvider(sceneLogs);
    ingest(workerLog('1', { module: 'restaurant' }, '账号 1 餐厅'));
    ingest(workerLog('2', { module: 'restaurant' }, '账号 2 餐厅'));
    provider.clearLogs('1');
    assert.deepEqual(provider.getLogs('1', { scene: 'restaurant' }), []);
    assert.deepEqual(createSceneLogStore({ dir }).list('1', 'restaurant'), []);
    assert.deepEqual(provider.getLogs('2', { scene: 'restaurant' }).map((entry) => entry.msg), ['账号 2 餐厅']);
    provider.clearLogs('all');
    assert.deepEqual(createSceneLogStore({ dir }).list('2', 'restaurant'), []);
    assert.deepEqual(fs.readdirSync(dir), [], '清空全部时场景日志文件也要删掉');
});

test('按账号清空时不误删 ID 前缀相同的其它账号', () => {
    const dir = tempDir();
    const store = createSceneLogStore({ dir });
    store.add(workerLog('1', { module: 'restaurant' }, '账号 1'));
    store.add(workerLog('10', { module: 'ranch' }, '账号 10'));
    store.clear('1');
    assert.deepEqual(createSceneLogStore({ dir }).list('1', 'restaurant'), []);
    assert.deepEqual(createSceneLogStore({ dir }).list('10', 'ranch').map((entry) => entry.msg), ['账号 10']);
});

test('页面读取餐厅的成功计时不进场景日志，失败的照常留存', () => {
    const store = createSceneLogStore({ dir: tempDir() });
    store.add(workerLog('1', { module: 'restaurant', event: 'restaurant_read', result: 'success' }, '读取餐厅 success'));
    store.add(workerLog('1', { module: 'restaurant', event: 'restaurant_read', result: 'queue_timeout' }, '读取餐厅 queue_timeout'));
    store.add(workerLog('1', { module: 'restaurant', event: 'restaurant_auto' }, '巡检'));
    assert.deepEqual(store.list('1', 'restaurant').map((entry) => entry.msg), ['读取餐厅 queue_timeout', '巡检']);

    // 旧版本已落盘的成功计时，重启加载时剔除。
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, '1-restaurant.jsonl'), [
        workerLog('1', { module: 'restaurant', event: 'restaurant_read', result: 'success' }, '旧计时'),
        workerLog('1', { module: 'restaurant', event: 'restaurant_auto' }, '旧巡检'),
    ].map((entry) => JSON.stringify(entry)).join('\n'));
    assert.deepEqual(createSceneLogStore({ dir }).list('1', 'restaurant').map((entry) => entry.msg), ['旧巡检']);
});

test('账号 ID 做了文件名净化，不产生路径穿越', () => {
    assert.equal(safeAccountKey('10001'), '10001');
    assert.equal(safeAccountKey('a_b'), 'a_b', '本来就安全的 ID 原样返回');
    assert.match(safeAccountKey('a/b'), /^a_b-[0-9a-f]{8}$/, '替换过的要补哈希');
    assert.notEqual(safeAccountKey('a/b'), safeAccountKey('a_b'), '替换后要补哈希，避免撞名');
    const dir = tempDir();
    const store = createSceneLogStore({ dir });
    store.add(workerLog('../../evil', { module: 'restaurant' }, '越界账号'));
    const names = fs.readdirSync(dir);
    assert.equal(names.length, 1);
    assert.match(names[0], /^_+evil-[0-9a-f]{8}-restaurant\.jsonl$/);
    assert.ok(!names[0].includes('/') && !names[0].includes('..'));
    assert.deepEqual(store.list('../../evil', 'restaurant').map((entry) => entry.msg), ['越界账号']);
});

test('默认每账号每场景保留 200 条，并接入引擎与接口', () => {
    assert.equal(SCENE_LOG_LIMIT, 200);
    const engine = read('core/src/runtime/runtime-engine.ts');
    assert.match(engine, /sceneLogs\.add\(entry\)/, 'worker 日志要进入场景日志库');
    assert.match(engine, /sceneLogs,/, '场景日志库要交给 data provider');
    const routes = read('core/src/controllers/admin/account-routes.ts');
    assert.equal((routes.match(/scene: req\.query\.scene \|\| ''/g) || []).length, 2, '单账号与全部账号两条分支都要透传 scene');
    assert.match(read('core/src/runtime/scene-log-store.ts'), /const SCENE_LOG_MODULES = \['restaurant', 'ranch'\]/);
    // 存储只搬后端，不碰 web：上游同提交的共享侧栏布局是本仓不跟的东西。
    assert.doesNotMatch(engine, /useSceneLogs/);
});
