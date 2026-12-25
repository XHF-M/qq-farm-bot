const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const test = require('node:test');
const { loadProto, types } = require('../dist/utils/proto');
const {
    KICKOUT_REASON_LABELS,
    kickoutReasonLabel,
    describeKickoutReason,
    isServerMaintenanceKick,
} = require('../dist/utils/kickout-reason');

function loadNetworkWithCapture() {
    const filename = path.resolve(__dirname, '../dist/utils/network.js');
    const realRequire = createRequire(filename);
    const logs = [];
    const overrides = {
        ws: { OPEN: 1 },
        '../services/scheduler': { createScheduler: () => ({ clear() {}, clearAll() {} }) },
        '../services/ace': { stopAceRuntime() {}, getAceDiagnostics: () => ({ replies: 7 }) },
        './crypto-wasm': { getDiagnostics: () => ({ ready: true, unsupportedAceVmCalls: 0 }) },
        './utils': { toLong: Number, toNum: Number, log(...args) { logs.push(args); }, logWarn() {} },
    };
    const sandbox = {
        require: name => overrides[name] || realRequire(name),
        module: { exports: {} }, exports: {}, Buffer, console, process,
    };
    vm.runInNewContext(`${fs.readFileSync(filename, 'utf8')}
        module.exports.inspectNotify = handleNotify;
        module.exports.installConnection = () => {
            ws = { readyState: 1, close() {} };
            currentConnection = { id: 1, socket: ws, phase: 'online', intentionalClose: false, finalized: false, loginInitialized: true, startedMono: performance.now() - 1000 };
        };
    `, sandbox, { filename });
    return { network: sandbox.module.exports, logs };
}

function kickoutEvent(reason, reasonMessage = '') {
    return types.EventMessage.encode(types.EventMessage.create({
        message_type: 'gamepb.userpb.KickoutNotify',
        body: types.KickoutNotify.encode(types.KickoutNotify.create({ reason, reason_message: reasonMessage })).finish(),
    })).finish();
}

test('KickoutReason 映射与官方 98 客户端枚举一致', () => {
    assert.equal(KICKOUT_REASON_LABELS[1], '账号已在其他地方登录');
    assert.equal(KICKOUT_REASON_LABELS[2], '账号已离线');
    assert.equal(KICKOUT_REASON_LABELS[3], '服务器已关闭');
    assert.equal(KICKOUT_REASON_LABELS[4], '服务器维护中，请稍后再试');
    assert.equal(KICKOUT_REASON_LABELS[6], '当前人气爆棚，服务器已达人数上限，请稍后再试');
    assert.equal(KICKOUT_REASON_LABELS[9], '账号被封禁');
    assert.equal(KICKOUT_REASON_LABELS[10], '客户端版本过低，请升级');
    assert.equal(KICKOUT_REASON_LABELS[11], '账号已申请注销');
    assert.equal(kickoutReasonLabel(4), '服务器维护中，请稍后再试');
    assert.equal(kickoutReasonLabel(99), '未知');
    assert.equal(describeKickoutReason(4, ''), '服务器维护中，请稍后再试');
    assert.equal(describeKickoutReason(4, '未知'), '服务器维护中，请稍后再试');
    assert.equal(describeKickoutReason(4, '服务端自定义文案'), '服务端自定义文案');
    assert.equal(describeKickoutReason(99, ''), '未知');
    assert.equal(isServerMaintenanceKick(3), true);
    assert.equal(isServerMaintenanceKick(4), true);
    assert.equal(isServerMaintenanceKick(5), true);
    assert.equal(isServerMaintenanceKick(1), false);
    assert.equal(isServerMaintenanceKick(9), false);
});

test('KickoutNotify 空 reason_message 时日志与事件都带中文原因', async () => {
    await loadProto();
    const { network, logs } = loadNetworkWithCapture();
    network.installConnection();
    let kicked;
    network.networkEvents.on('kickout', value => { kicked = value; });
    network.inspectNotify({ body: kickoutEvent(4) });
    assert.equal(kicked.reasonCode, 4);
    assert.equal(kicked.reason, '服务器维护中，请稍后再试');
    assert.equal(kicked.reasonLabel, '服务器维护中，请稍后再试');
    assert.ok(logs.some(args => args.join(' ').includes('原因: 服务器维护中，请稍后再试 (4)')));
});

test('KickoutNotify 带服务端文案时优先展示，未知码保留数字', async () => {
    await loadProto();
    const { network, logs } = loadNetworkWithCapture();
    network.installConnection();
    let kicked;
    network.networkEvents.on('kickout', value => { kicked = value; });
    network.inspectNotify({ body: kickoutEvent(1, '账号已在其他地方登录') });
    assert.equal(kicked.reason, '账号已在其他地方登录');
    assert.equal(kicked.reasonLabel, '账号已在其他地方登录');
    assert.ok(logs.some(args => args.join(' ').includes('原因: 账号已在其他地方登录 (1)')));
});
