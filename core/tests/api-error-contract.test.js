const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');

const express = require('express');
const {
    createAuthRequired,
    handleApiError,
    sendApiErrorCode,
} = require('../dist/controllers/admin/middleware.js');
const { mountFarmRoutes } = require('../dist/controllers/admin/farm-routes.js');

/**
 * 错误码契约（docs/dev-board/api-error-codes.md §3/§4）的行为锁：
 * `{ ok:false, error, code, upstreamCode?, retryable? }`。
 * 重点：上游 SCREAMING_SNAKE 码不再被 Number() 吃掉，网关数字码进 upstreamCode，
 * `error` 永远是字符串（web/src/api/index.ts:31-33 读它）。
 */

const TOKEN = 'test-token';
let server;
let base;

function sentinelApp() {
    const app = express();
    app.use(express.json());
    const authRequired = createAuthRequired({ tokens: new Set([TOKEN]) });

    app.get('/auth', authRequired, (_req, res) => res.json({ ok: true }));

    const fail = (build) => (_req, res) => {
        try {
            throw build();
        } catch (e) {
            handleApiError(res, e);
        }
    };

    app.get('/business-code', fail(() => Object.assign(new Error('餐厅名称不能超过 20 个字'), { code: 'RESTAURANT_INVALID_INPUT' })));
    app.get('/invalid-config', fail(() => Object.assign(new Error('餐厅补货阈值必须是 0–99 的整数百分比'), { code: 'INVALID_CONFIG' })));
    app.get('/gateway', fail(() => Object.assign(
        new Error('gamepb.restaurantpb.RestaurantService.RestockDish 错误: code=1048002 菜谱不存在'),
        { name: 'GatewayError', code: 1048002, errorMessage: '菜谱不存在' },
    )));
    app.get('/offline', fail(() => new Error('账号未运行')));
    app.get('/timeout', fail(() => new Error('API Timeout')));
    app.get('/timeout-prefix', fail(() => new Error('请求超时: getFarmStatus')));
    app.get('/closed', fail(() => new Error('连接未打开: ws')));
    app.get('/not-logged-in', fail(() => new Error('账号尚未登录: 12345')));
    app.get('/busy', fail(() => new Error('请求队列已满，稍后再试')));
    app.get('/proto', fail(() => new Error('解码失败: farmpb.StatusReply')));
    app.get('/unknown', fail(() => new Error('boom')));
    app.get('/config-ack', fail(() => Object.assign(new Error('配置下发未确认'), { code: 'CONFIG_ACK_TIMEOUT' })));
    app.get('/handwritten', (_req, res) => sendApiErrorCode(res, 400, 'MISSING_ACCOUNT_ID', 'Missing x-account-id'));

    return app;
}

before(async () => {
    const app = sentinelApp();
    // 真实挂载 farm 路由：验证「缺 x-account-id」不再返回 200
    mountFarmRoutes(app, { tokens: new Set([TOKEN]), provider: null });
    server = await new Promise((resolve) => {
        const instance = app.listen(0, () => resolve(instance));
    });
    base = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((resolve) => server.close(resolve)));

async function getJson(path, headers = {}) {
    const response = await fetch(`${base}${path}`, { headers });
    return { status: response.status, body: await response.json() };
}

test('未带 token：401 + AUTH_UNAUTHORIZED，error 仍是字符串', async () => {
    const { status, body } = await getJson('/auth');
    assert.equal(status, 401);
    assert.equal(body.ok, false);
    assert.equal(body.error, 'Unauthorized');
    assert.equal(body.code, 'AUTH_UNAUTHORIZED');
});

test('业务字符串码原样透传，不再被 Number() 吃掉', async () => {
    const { status, body } = await getJson('/business-code');
    assert.equal(status, 500);
    assert.equal(body.ok, false);
    assert.equal(body.error, '餐厅名称不能超过 20 个字');
    assert.equal(body.code, 'RESTAURANT_INVALID_INPUT');
    assert.equal(body.retryable, undefined);
});

test('配置层 INVALID_CONFIG 透传', async () => {
    const { body } = await getJson('/invalid-config');
    assert.equal(body.code, 'INVALID_CONFIG');
    assert.equal(body.error, '餐厅补货阈值必须是 0–99 的整数百分比');
});

test('网关协议错：200 软错 + GATEWAY_PROTOCOL_ERROR + upstreamCode 数字', async () => {
    const { status, body } = await getJson('/gateway');
    assert.equal(status, 200);
    assert.equal(body.ok, false);
    assert.equal(body.code, 'GATEWAY_PROTOCOL_ERROR');
    assert.equal(body.upstreamCode, 1048002);
    assert.equal(body.error, '菜谱不存在');
});

test('账号未运行：文案与 200 保持旧行为，且可重试', async () => {
    const { status, body } = await getJson('/offline');
    assert.equal(status, 200);
    assert.equal(body.error, '账号未运行');
    assert.equal(body.code, 'ACCOUNT_OFFLINE');
    assert.equal(body.retryable, true);
});

test('判定表：超时 / 连接断 / 未登录 / 忙 / 解码失败 各归其码', async () => {
    const cases = [
        ['/timeout', 'UPSTREAM_TIMEOUT', true],
        ['/timeout-prefix', 'UPSTREAM_TIMEOUT', true],
        ['/closed', 'CONNECTION_CLOSED', true],
        ['/not-logged-in', 'NOT_LOGGED_IN', true],
        ['/busy', 'BUSY', true],
        // 解码失败是软错但重试无意义（同一份 proto 再解一次还是失败），不给 retryable。
        ['/proto', 'PROTO_DECODE_FAILED', undefined],
    ];
    for (const [path, code, retryable] of cases) {
        const { status, body } = await getJson(path);
        assert.equal(status, 200, `${path} 应为 200 软错`);
        assert.equal(body.code, code, `${path} 的 code`);
        assert.equal(body.retryable, retryable, `${path} 的 retryable`);
        assert.equal(typeof body.error, 'string');
    }
});

test('未知异常：500 + UPSTREAM_FAILED，不给 retryable', async () => {
    const { status, body } = await getJson('/unknown');
    assert.equal(status, 500);
    assert.equal(body.error, 'boom');
    assert.equal(body.code, 'UPSTREAM_FAILED');
    assert.equal(body.retryable, undefined);
});

test('worker 配置下发码收敛成 CONFIG_UNCONFIRMED，原码进 upstreamCode', async () => {
    const { body } = await getJson('/config-ack');
    assert.equal(body.code, 'CONFIG_UNCONFIRMED');
    assert.equal(body.upstreamCode, 'CONFIG_ACK_TIMEOUT');
    assert.equal(body.retryable, true);
});

test('sendApiErrorCode：手写分支直接给码给状态', async () => {
    const { status, body } = await getJson('/handwritten');
    assert.equal(status, 400);
    assert.deepEqual(body, { ok: false, error: 'Missing x-account-id', code: 'MISSING_ACCOUNT_ID' });
});

test('farm /api/status 缺账号：从 200 改成 400 + MISSING_ACCOUNT_ID', async () => {
    const { status, body } = await getJson('/api/status');
    assert.equal(status, 400);
    assert.equal(body.ok, false);
    assert.equal(body.code, 'MISSING_ACCOUNT_ID');
    assert.equal(body.error, 'Missing x-account-id');
});
