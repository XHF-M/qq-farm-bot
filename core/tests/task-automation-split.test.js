const assert = require('node:assert/strict');
const test = require('node:test');

const storePath = require.resolve('../dist/models/store');
const networkPath = require.resolve('../dist/utils/network');
const protoPath = require.resolve('../dist/utils/proto');
const utilsPath = require.resolve('../dist/utils/utils');
const schedulerPath = require.resolve('../dist/services/scheduler');
const statsPath = require.resolve('../dist/services/stats');

/**
 * 开关状态：农场腿（task / growth_task）和餐厅腿（restaurant_auto_task_*）各管各的。
 * 测试里统一用 setFlags 一次性写全，避免上一条用例的残留值漏到下一條。
 */
const flags = {};

require.cache[storePath] = {
    id: storePath,
    filename: storePath,
    loaded: true,
    exports: { isAutomationOn: key => !!flags[key] },
};

const methods = [];
const creates = [];
const logs = [];
const state = { taskInfo: null };

require.cache[networkPath] = {
    id: networkPath,
    filename: networkPath,
    loaded: true,
    exports: {
        networkEvents: { on() {}, off() {} },
        sendMsgAsync: async (_service, method) => {
            methods.push(method);
            if (method === 'ClientReportProgress') {
                // 服务器确认上报后进度顶满
                const targetId = creates.filter(c => c.name === 'ClientReportProgressRequest').pop()?.v?.task_id;
                state.taskInfo = {
                    ...state.taskInfo,
                    growth_tasks: (state.taskInfo.growth_tasks || []).map(task => (
                        Number(task.id) === Number(targetId) ? { ...task, progress: task.total_progress } : task
                    )),
                };
            }
            return { body: null };
        },
    },
};

function fakeType(name, decode) {
    return {
        create: (value) => {
            creates.push({ name, v: value || {} });
            return value || {};
        },
        encode: () => ({ finish: () => Buffer.alloc(0) }),
        decode,
    };
}

require.cache[protoPath] = {
    id: protoPath,
    filename: protoPath,
    loaded: true,
    exports: {
        types: {
            TaskInfoRequest: fakeType('TaskInfoRequest', () => ({})),
            TaskInfoReply: fakeType('TaskInfoReply', () => ({ task_info: state.taskInfo })),
            ClaimTaskRewardRequest: fakeType('ClaimTaskRewardRequest', () => ({})),
            ClaimTaskRewardReply: fakeType('ClaimTaskRewardReply', () => ({ items: [] })),
            ClaimDailyRewardRequest: fakeType('ClaimDailyRewardRequest', () => ({})),
            ClaimDailyRewardReply: fakeType('ClaimDailyRewardReply', () => ({ items: [] })),
            ClientReportProgressRequest: fakeType('ClientReportProgressRequest', () => ({})),
            ClientReportProgressReply: fakeType('ClientReportProgressReply', () => ({ task_info: state.taskInfo })),
        },
    },
};

require.cache[utilsPath] = {
    id: utilsPath,
    filename: utilsPath,
    loaded: true,
    exports: {
        log: (module, message, meta) => logs.push({ module, message, meta }),
        logWarn: (module, message, meta) => logs.push({ module, message, meta, warn: true }),
        toNum: value => Number(value) || 0,
        toLong: value => value,
        sleep: async () => {},
        getSystemDateKey: () => 'test-date',
    },
};

require.cache[schedulerPath] = {
    id: schedulerPath,
    filename: schedulerPath,
    loaded: true,
    exports: { createScheduler: () => ({ setTimeoutTask() {}, clearAll() {} }) },
};

require.cache[statsPath] = {
    id: statsPath,
    filename: statsPath,
    loaded: true,
    exports: { recordOperation() {} },
};

const {
    checkAndClaimTasks,
    resetTaskPollClockForTest,
    getRestaurantTaskSnapshot,
    claimRestaurantTasks,
} = require('../dist/services/task');

/** 四个开关一次写全，没写的按 false。 */
function setFlags(next) {
    for (const key of [
        'task', 'growth_task',
        'restaurant_auto_task_growth', 'restaurant_auto_task_daily',
    ]) {
        flags[key] = !!next[key];
    }
}

/** 造一份农场任务快照：每日 1 条已完成、成长 2 条（一条已完成、一条可上报补齐）、主线 1 条已完成。 */
function makeTaskInfo() {
    return {
        actives: [],
        daily_tasks: [
            { id: 901, desc: '收获3次作物', progress: 3, total_progress: 3, is_unlocked: true, is_claimed: false, task_type: 2 },
        ],
        growth_tasks: [
            { id: 101046, desc: '等级提升至138级', progress: 138, total_progress: 138, is_unlocked: true, is_claimed: false, task_type: 1, cond_type: 1 },
            { id: 101047, desc: '使用客户端功能1次', progress: 0, total_progress: 1, is_unlocked: true, is_claimed: false, task_type: 1, cond_type: 15 },
        ],
        tasks: [
            { id: 300, desc: '主线：完成一次巡田', progress: 1, total_progress: 1, is_unlocked: true, is_claimed: false, task_type: 3 },
        ],
    };
}

/**
 * 造一份「三场景混在一起」的快照：农场 101046/901、牧场 300001、餐厅 500001/600001。
 * 用来验证餐厅任务快照只认 500001+ / 600001+ 这两段，农场主线绝不外溢。
 */
function makeMixedTaskInfo() {
    return {
        actives: [],
        daily_tasks: [
            { id: 901, desc: '收获3次作物', progress: 3, total_progress: 3, is_unlocked: true, is_claimed: false, task_type: 2 },
            { id: 600001, desc: '进入自家餐厅', progress: 1, total_progress: 1, is_unlocked: true, is_claimed: false, task_type: 6 },
        ],
        growth_tasks: [
            { id: 101046, desc: '等级提升至138级', progress: 138, total_progress: 138, is_unlocked: true, is_claimed: false, task_type: 1, cond_type: 1 },
            { id: 500001, desc: '餐厅等级提升至2级', progress: 2, total_progress: 2, is_unlocked: true, is_claimed: false, task_type: 6, cond_type: 1 },
        ],
        tasks: [
            { id: 300001, desc: '牧场：解锁牛棚', progress: 1, total_progress: 1, is_unlocked: true, is_claimed: false, task_type: 4 },
        ],
    };
}

function reset() {
    methods.length = 0;
    creates.length = 0;
    logs.length = 0;
    state.taskInfo = makeTaskInfo();
    resetTaskPollClockForTest();
}

function claimedIds() {
    return creates.filter(c => c.name === 'ClaimTaskRewardRequest').map(c => Number(c.v.id));
}

/** 每次 TaskInfo 请求带上的 global_scene_id（0 = 没带 = 农场默认场景）。 */
function requestedScenes() {
    return creates
        .filter(c => c.name === 'TaskInfoRequest')
        .map(c => Number(c.v.global_scene_id) || 0);
}

test('任务自动化：每日任务与主线任务各受自己的开关控制，两个都关就完全不发请求', async () => {
    reset();
    setFlags({});

    await checkAndClaimTasks();

    assert.deepEqual(methods, []);
});

test('任务自动化：只开每日任务时，只领每日任务，不碰成长/主线', async () => {
    reset();
    setFlags({ task: true });

    await checkAndClaimTasks();

    assert.ok(!methods.includes('ClientReportProgress'), '主线开关关闭时不该上报客户端成长任务');
    assert.deepEqual(claimedIds(), [901]);
});

test('任务自动化：只开主线任务时，补齐客户端上报任务并领成长+主线，不领每日', async () => {
    reset();
    setFlags({ growth_task: true });

    await checkAndClaimTasks();

    assert.ok(methods.includes('ClientReportProgress'), '主线开关开启时应当上报客户端成长任务');
    // doClaim 领完成长任务后会再拉一次 TaskInfo（服务器一次只暴露一条），所以只校验收/发的动作类型
    assert.ok(methods.slice(0, 3).every(name => ['TaskInfo', 'ClientReportProgress'].includes(name)));
    const ids = claimedIds().sort((a, b) => a - b);
    assert.deepEqual(ids, [300, 101046, 101047]);
    assert.ok(!ids.includes(901), '每日开关关闭时不该领每日任务');
});

test('任务自动化：两个都开时，每日+成长+主线全都处理', async () => {
    reset();
    setFlags({ task: true, growth_task: true });

    await checkAndClaimTasks();

    const ids = claimedIds().sort((a, b) => a - b);
    assert.deepEqual(ids, [300, 901, 101046, 101047]);
});

test('任务自动化：主线任务进度只在变化时打一次日志，避免每次巡查刷屏', async () => {
    reset();
    setFlags({ growth_task: true });

    // 把成长任务改成不可领（进度没到），这样只走日志分支
    state.taskInfo.growth_tasks = [
        { id: 101048, desc: '等级提升至139级', progress: 5, total_progress: 139, is_unlocked: true, is_claimed: false, task_type: 1, cond_type: 1 },
    ];
    state.taskInfo.tasks = [];

    await checkAndClaimTasks();
    const first = logs.filter(row => String(row.meta?.scope) === 'growth' && String(row.message).includes('主线任务')).length;
    // 清掉轮询节流再跑一次，确保这次测的是「日志去重」而不是「被节流跳过」
    resetTaskPollClockForTest();
    await checkAndClaimTasks();
    const second = logs.filter(row => String(row.meta?.scope) === 'growth' && String(row.message).includes('主线任务')).length;

    assert.equal(first, 1);
    assert.equal(second, 1, '进度没变不该重复打印');
});

test('任务自动化：主动轮询有 60 秒节流，农场班次几秒一轮也不会反复打 TaskInfo', async () => {
    reset();
    setFlags({ task: true, growth_task: true });

    await checkAndClaimTasks();
    const firstRound = methods.filter(name => name === 'TaskInfo').length;
    assert.ok(firstRound >= 1);

    methods.length = 0;
    // 不清节流时钟，模拟农场班次紧接着又调一次
    await checkAndClaimTasks();
    assert.deepEqual(methods, [], '60 秒内重复调用应当直接返回，不发任何 RPC');
});

// ============ 餐厅任务（global_scene_id = 3） ============

test('餐厅任务：只开餐厅开关时拉的是 global_scene_id=3，绝不碰农场主线', async () => {
    reset();
    state.taskInfo = makeMixedTaskInfo();
    setFlags({ restaurant_auto_task_growth: true, restaurant_auto_task_daily: true });

    await checkAndClaimTasks();

    assert.ok(
        requestedScenes().every(scene => scene === 3),
        `餐厅腿的 TaskInfo 必须带 global_scene_id=3，实际: ${requestedScenes().join(',')}`,
    );
    const ids = claimedIds().sort((a, b) => a - b);
    assert.deepEqual(ids, [500001, 600001]);
    assert.ok(!ids.includes(101046), '农场主线 101046 不能在餐厅腿里被领');
    assert.ok(!ids.includes(901), '农场每日 901 不能在餐厅腿里被领');
    assert.ok(!ids.includes(300001), '牧场任务 300001 不能在餐厅腿里被领');
});

test('餐厅任务：两个餐厅开关都关时，即便农场开关开着也不会跑到场景 3', async () => {
    reset();
    setFlags({ task: true, growth_task: true });

    await checkAndClaimTasks();

    assert.ok(
        requestedScenes().every(scene => scene === 0),
        `农场腿不该带场景 id，实际: ${requestedScenes().join(',')}`,
    );
    const ids = claimedIds().sort((a, b) => a - b);
    assert.deepEqual(ids, [300, 901, 101046, 101047]);
});

test('餐厅任务快照：只保留 500001+ / 600001+，currentTask 指向餐厅成长任务', async () => {
    reset();
    state.taskInfo = makeMixedTaskInfo();

    const snapshot = await getRestaurantTaskSnapshot();

    assert.equal(snapshot.total, 2);
    assert.deepEqual(snapshot.growth.map(t => t.id), [500001]);
    assert.deepEqual(snapshot.daily.map(t => t.id), [600001]);
    assert.equal(snapshot.currentTask.id, 500001);
    assert.equal(snapshot.currentTask.sceneId, 3, '任务行要带场景 id，领完刷新才不会串场景');
    assert.equal(snapshot.doneToday, false);
    assert.equal(snapshot.completedDailyCount, 0);
    assert.equal(snapshot.totalDailyCount, 1);
});

test('餐厅任务：手点一键领取 force 时无视开关', async () => {
    reset();
    state.taskInfo = makeMixedTaskInfo();
    setFlags({});

    const result = await claimRestaurantTasks(true);

    assert.deepEqual(claimedIds().sort((a, b) => a - b), [500001, 600001]);
    assert.equal(result.growth, 1);
    assert.equal(result.daily, 1);
    assert.equal(result.skipped, false);
});

test('餐厅任务：自动化调用（非 force）在开关全关时直接跳过，不发任何请求', async () => {
    reset();
    state.taskInfo = makeMixedTaskInfo();
    setFlags({});

    const result = await claimRestaurantTasks();

    assert.deepEqual(methods, []);
    assert.equal(result.skipped, true);
});
