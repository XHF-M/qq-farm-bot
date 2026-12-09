const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const store = require('../dist/models/store');

const SRC = path.join(__dirname, '..', 'src');

function addProbe() {
    const data = store.addOrUpdateAccount({ name: '__test_auto_start__', code: 'x', platform: 'qq' });
    return String(data.accounts.at(-1).id);
}

function cleanup(id) {
    if (!id) return;
    try { store.deleteAccount(id); } catch { /* 可能已删除 */ }
}

function readAutoStart(id) {
    const acc = store.getAccounts().accounts.find(a => String(a.id) === id);
    return acc && acc.autoStart;
}

test('autoStart：默认关闭，旧账号缺省也视为 false', () => {
    const id = addProbe();
    try {
        assert.equal(readAutoStart(id), false, '未指定 autoStart 时默认 false');
    }
    finally { cleanup(id); }
});

test('autoStart：addOrUpdateAccount 白名单允许写入并持久化 true/false', () => {
    const id = addProbe();
    try {
        store.addOrUpdateAccount({ id, autoStart: true });
        assert.equal(readAutoStart(id), true, '应能写入 true');
        store.addOrUpdateAccount({ id, autoStart: false });
        assert.equal(readAutoStart(id), false, '应能写回 false');
    }
    finally { cleanup(id); }
});

test('autoStart：专用 API 存在且不复用会重启账号的 /api/accounts', () => {
    const routes = fs.readFileSync(path.join(SRC, 'controllers', 'admin', 'account-routes.ts'), 'utf8');
    assert.match(routes, /app\.post\('\/api\/account\/auto-start'/, '应有专用 auto-start 接口');
    const at = routes.indexOf("'/api/account/auto-start'");
    const apiBlock = routes.slice(at, at + 1000);
    assert.ok(!apiBlock.includes('startAccount') && !apiBlock.includes('restartAccount'), '该接口不得触发账号重启');
    assert.match(apiBlock, /typeof body\.autoStart !== 'boolean'/, '应校验布尔参数');
});

test('autoStart：启动逻辑按账号开关过滤，并保留 FARM_AUTO_START 全启兼容', () => {
    const engine = fs.readFileSync(path.join(SRC, 'runtime', 'runtime-engine.ts'), 'utf8');
    assert.match(engine, /acc\.autoStart === true/, '非 managed 路径按 autoStart 过滤');
    assert.match(engine, /forceStartAll \|\| account\.autoStart === true/, 'managed 路径按 autoStart 或强制全启');
    assert.match(engine, /if \(session \|\|/, '已有在线会话必须无条件恢复');

    const client = fs.readFileSync(path.join(SRC, '..', 'client.ts'), 'utf8');
    assert.match(client, /autoStartAccounts: true/, '默认走账号开关过滤流程');
    assert.match(client, /forceStartAll: process\.env\.FARM_AUTO_START === '1'/, 'FARM_AUTO_START 作为强制全启');
});
