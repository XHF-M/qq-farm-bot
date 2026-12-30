const assert = require('node:assert/strict');
const test = require('node:test');

const networkPath = require.resolve('../dist/utils/network');
const protoPath = require.resolve('../dist/utils/proto');
const utilsPath = require.resolve('../dist/utils/utils');

const outcomes = [];

require.cache[networkPath] = {
    exports: {
        sendMsgAsync: async () => {
            const next = outcomes.shift();
            if (!next) return {};
            return next();
        },
        getUserState: () => ({ gid: 1 }),
    },
};
require.cache[protoPath] = {
    exports: {
        types: {
            FertilizeRequest: {
                create: value => value,
                encode: () => ({ finish: () => Buffer.alloc(0) }),
            },
            // fertilize 每块地成功后用 FertilizeReply 解 changed_lands，缺这个类型会抛错中断循环。
            FertilizeReply: { decode: () => ({ land: [] }) },
        },
    },
};
require.cache[utilsPath] = {
    exports: {
        toLong: value => value,
        toNum: value => Number(value) || 0,
        sleep: async () => {},
        randomDelay: async () => {},
        log: () => {},
        logWarn: () => {},
    },
};

const { fertilize, isSkippableFertilizeLandError } = require('../dist/services/farm/api');

test('isSkippableFertilizeLandError recognizes per-land fertilize rejects', () => {
    assert.equal(isSkippableFertilizeLandError({ code: 1001024 }), true);
    assert.equal(isSkippableFertilizeLandError({ code: 1001025, message: '之前阶段已使用了该化肥' }), true);
    assert.equal(isSkippableFertilizeLandError(new Error('PlantService.Fertilize 错误: code=1001025 之前阶段已使用了该化肥')), true);
    assert.equal(isSkippableFertilizeLandError(new Error('code=1000019 肥料不足')), false);
    assert.equal(isSkippableFertilizeLandError(new Error('network down')), false);
});

test('fertilize skips 1001025 lands and continues, then stops on other errors', async () => {
    outcomes.push(
        () => {
            const error = new Error('PlantService.Fertilize 错误: code=1001025 之前阶段已使用了该化肥');
            error.code = 1001025;
            throw error;
        },
        () => ({}),
        () => {
            const error = new Error('PlantService.Fertilize 错误: code=1001024 当前阶段不可施肥');
            error.code = 1001024;
            throw error;
        },
        () => ({}),
        () => {
            throw new Error('PlantService.Fertilize 错误: code=1000019 肥料不足');
        },
        () => ({}),
    );

    const count = await fertilize([1, 2, 3, 4, 5, 6], 1011, false);
    assert.equal(count, 2);
    assert.equal(outcomes.length, 1);
});

test('自动施肥日志带目标地块 ID，可定位给哪块地施肥', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'services', 'farm', 'planting.ts'), 'utf8');

    // 普通肥成功/0 块、有机肥三条汇总日志都要列出地块，并在 meta 带 landIds 便于筛选。
    assert.ok(src.includes('块地施普通化肥（地块: ${normalTargets.join(\',\')}'), '普通肥成功日志缺少地块 ID');
    assert.ok(src.includes('普通化肥施肥 0/${normalTargets.length} 块（地块: ${normalTargets.join(\',\')}'), '普通肥 0 块日志缺少地块 ID');
    assert.ok(src.includes('共施 ${fertilizedOrganic} 次（地块: ${organicTargets.join(\',\')}'), '有机肥日志缺少地块 ID');
    assert.ok(src.includes('landIds: normalTargets'), '普通肥 meta 缺少 landIds');
    assert.ok(src.includes('landIds: organicTargets'), '有机肥 meta 缺少 landIds');
});
