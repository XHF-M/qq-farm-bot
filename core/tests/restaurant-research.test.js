const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

// F-20：试配探测记录落在 data 目录（`FARM_DATA_DIR` 下的 restaurant-trial-probe.json），
// 记录里带着「已经试过哪些组合」。用例必须给它一个临时目录，否则同一组合第二次跑就会被
// 跳过（本文件里的试配用例池子都只有一种组合，串味后第二轮就全部判成「已试遍」）。
process.env.FARM_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qf-restaurant-research-'));
process.on('exit', () => {
    try { fs.rmSync(process.env.FARM_DATA_DIR, { recursive: true, force: true }); } catch { /* 清理失败无所谓 */ }
});

// 餐厅菜谱「开始研发 / 加速研发」的口径回归锁（2026-12-29 修正）：
//   recipe_state 枚举（客户端协议包导出）：UNKNOWN=0 / RESEARCHABLE=1 / MASTERED=2 /
//   LEVEL_LOCKED=3 / RESEARCHING=4。服务端把「已学会」回 2；没学会又不在当前菜系、或配置
//   没有 research_cost 的菜回 0（不是可研发，点了必回 1054204 菜品不支持研发）。
//   所以可研发 = 未学会 && 不在研发中 && 配置有 research_cost &&（state===1 或 state===0 且当前菜系）。

// 凉拌三丝：川菜（cuisine_id=1，跟 mock 的当前菜系一致），配置有 research_cost。
const DISH_ID = 1901009;
// 剁椒炒鸡蛋：湘菜（cuisine_id=4），不在当前菜系，即使 state=0 也不能研发。
const OTHER_CUISINE_DISH_ID = 1904004;
// 冰水：通用配餐（cuisine_id=0），配置没有 research_cost，永远不能研发。
const DRINK_DISH_ID = 1900402;

async function buildTypes() {
    const root = new protobuf.Root();
    await root.load([
        path.join(__dirname, '../src/proto/restaurantpb.proto'),
        path.join(__dirname, '../src/proto/corepb.proto'),
        path.join(__dirname, '../src/proto/shoppb.proto'),
    ], { keepCase: true });
    const ns = root.lookup('gamepb.restaurantpb');
    const types = {};
    for (const [name, def] of Object.entries(ns.nested || {})) {
        if (def instanceof protobuf.Type) types[`Restaurant${name}`] = def;
    }
    return types;
}

function createDeps(types, send) {
    return {
        types,
        send,
        inScene: run => run(null),
        getBag: async () => ({}),
        getBagItems: () => [],
        getServerTimeSec: () => 1798430800,
        int64String: v => (v == null ? '0' : String(v)),
        int64Number: v => Number(v || 0),
        itemDto: item => ({
            id: String(item?.id ?? ''),
            count: String(item?.count ?? '0'),
            name: String(item?.id ?? ''),
            image: '',
        }),
        businessError: (code, message) => Object.assign(new Error(message), { code }),
        serializeMutation: fn => fn(),
    };
}

function encode(types, typeName, object) {
    const type = types[typeName];
    if (!type) throw new Error(`协议类型缺失: ${typeName}`);
    return Buffer.from(type.encode(type.fromObject(object)).finish());
}

/**
 * 造一个服务：GetAllRecipeProgress 回指定的菜谱进度，ResearchRecipe / SpeedUpRecipeResearch
 * 计数并回研发中。`progress` 里放什么，决定了前置判断走哪条分支。
 */
async function createService(progress, options = {}) {
    const types = await buildTypes();
    const { createRestaurantService } = require('../dist/services/restaurant');
    const calls = { research: 0, speedUp: 0, speedUpCount: null, reveal: 0, trial: 0, trialIngredients: null, trials: [], methods: [] };
    const dishId = String(options.dishId || DISH_ID);
    const service = createRestaurantService(createDeps(types, async (_service, method, payload) => {
        calls.methods.push(method);
        if (method === 'GetAllRecipeProgress') {
            return {
                body: encode(types, 'RestaurantRecipeProgressOverview', {
                    cuisine_id: options.cuisineId ?? 1,
                    recipes: { [dishId]: { dish_id: dishId, ...progress } },
                }),
            };
        }
        if (method === 'ResearchRecipe') {
            calls.research += 1;
            // 模拟服务端要求先试配：试配成功前一律回 1054208。
            if (options.trialRequired && calls.trial === 0) {
                throw Object.assign(new Error('gamepb.restaurantpb.RestaurantRecipeService.ResearchRecipe 错误: code=1054208 请先试配成功'), { code: 1054208 });
            }
            return {
                body: encode(types, 'RestaurantResearchRecipeReply', {
                    recipe: {
                        dish_id: dishId,
                        recipe_state: 4,
                        research_progress: {
                            start_at_ms: 1798430800000,
                            duration_ms: 3600000,
                            end_at_ms: 1798434400000,
                        },
                    },
                    costs: [{ id: 1001, count: 2 }],
                }),
            };
        }
        if (method === 'RevealRecipe') {
            calls.reveal += 1;
            return {
                body: encode(types, 'RestaurantRevealRecipeReply', {
                    ingredient_ids: options.revealIngredients || [1070002, 40066],
                    costs: [{ id: 1034, count: 10 }],
                }),
            };
        }
        if (method === 'TrialRecipe') {
            calls.trial += 1;
            const request = types.RestaurantTrialRecipeRequest.decode(payload);
            calls.trialIngredients = request.ingredient_ids.map(id => String(id));
            calls.trials.push(calls.trialIngredients);
            // 1054209「试配食材种类数错误」：由用例按提交的种类数决定是否拒绝。
            if (typeof options.trialReject === 'function' && options.trialReject(calls.trialIngredients)) {
                throw Object.assign(
                    new Error('gamepb.restaurantpb.RestaurantRecipeService.TrialRecipe 错误: code=1054209 试配食材种类数错误'),
                    { code: 1054209 },
                );
            }
            return {
                body: encode(types, 'RestaurantTrialRecipeReply', {
                    matched: options.trialMatched !== false,
                    trial_progress: {
                        fail_count: options.trialMatched === false ? 1 : 0,
                        can_reveal: false,
                        ingredient_ids: request.ingredient_ids,
                    },
                }),
            };
        }
        if (method === 'SpeedUpRecipeResearch') {
            calls.speedUp += 1;
            const request = types.RestaurantSpeedUpRecipeResearchRequest.decode(payload);
            calls.speedUpCount = Number(request.count);
            return {
                body: encode(types, 'RestaurantSpeedUpRecipeResearchReply', {
                    recipe: {
                        dish_id: dishId,
                        recipe_state: 4,
                        research_progress: {
                            start_at_ms: 1798430800000,
                            duration_ms: 3600000,
                            end_at_ms: 1798432000000,
                        },
                    },
                    costs: [{ id: 1035, count: 1 }],
                }),
            };
        }
        return { body: Buffer.alloc(0) };
    }));
    return { service, calls };
}

test('菜谱研发：当前菜系 state=0 且有研发配方 → 真发 ResearchRecipe，回研发剩余时长与消耗', async () => {
    const { service, calls } = await createService({ recipe_state: 0 });

    const result = await service.researchRestaurantDish(DISH_ID);

    assert.equal(calls.research, 1, '可研发时必须真发协议');
    assert.equal(result.skipped, false);
    assert.equal(result.dishId, String(DISH_ID));
    assert.equal(result.research.endAtMs, '1798434400000');
    assert.equal(result.costs.length, 1);
    assert.equal(result.costs[0].count, '2');
});

test('菜谱研发：state=RESEARCHABLE(1) 也认（服务端按枚举回 1 时照样能研发）', async () => {
    const { service, calls } = await createService({ recipe_state: 1 });

    const result = await service.researchRestaurantDish(DISH_ID);

    assert.equal(calls.research, 1);
    assert.equal(result.skipped, false);
});

test('菜谱研发：已学会（state=MASTERED(2)）不发 ResearchRecipe，直接 skipped', async () => {
    const { service, calls } = await createService({ recipe_state: 2 });

    const result = await service.researchRestaurantDish(DISH_ID);

    assert.equal(calls.research, 0);
    assert.equal(result.skipped, true);
    assert.match(String(result.reason), /已经学会/);
});

test('菜谱研发：正在研发中（state=RESEARCHING(4) 或带 research_progress）不发 ResearchRecipe', async () => {
    const byState = await createService({ recipe_state: 4 });
    const r1 = await byState.service.researchRestaurantDish(DISH_ID);
    assert.equal(byState.calls.research, 0);
    assert.equal(r1.skipped, true);
    assert.match(String(r1.reason), /正在研发/);

    const byProgress = await createService({
        recipe_state: 0,
        research_progress: { start_at_ms: 1798430800000, duration_ms: 3600000, end_at_ms: 1798434400000 },
    });
    const r2 = await byProgress.service.researchRestaurantDish(DISH_ID);
    assert.equal(byProgress.calls.research, 0);
    assert.equal(r2.skipped, true);
    assert.match(String(r2.reason), /正在研发/);
});

test('菜谱研发：非当前菜系的菜（state=0）不发协议，提示先切菜系', async () => {
    const { service, calls } = await createService({ recipe_state: 0 }, {
        dishId: OTHER_CUISINE_DISH_ID,
        cuisineId: 1,
    });

    const result = await service.researchRestaurantDish(OTHER_CUISINE_DISH_ID);

    assert.equal(calls.research, 0);
    assert.equal(result.skipped, true);
    assert.match(String(result.reason), /当前菜系/);
});

test('菜谱研发：没有 research_cost 的通用配餐不发协议，提示不支持研发', async () => {
    const { service, calls } = await createService({ recipe_state: 0 }, {
        dishId: DRINK_DISH_ID,
        cuisineId: 0,
    });

    const result = await service.researchRestaurantDish(DRINK_DISH_ID);

    assert.equal(calls.research, 0);
    assert.equal(result.skipped, true);
    assert.match(String(result.reason), /不支持研发/);
});

test('菜谱研发：state 异常值（-1）且未学会也不发协议', async () => {
    const { service, calls } = await createService({ recipe_state: -1 });

    const result = await service.researchRestaurantDish(DISH_ID);

    assert.equal(calls.research, 0);
    assert.equal(result.skipped, true);
    assert.match(String(result.reason), /不可研发/);
});

test('菜谱研发：缺 dishId 直接报错，不发任何请求', async () => {
    const { service, calls } = await createService({ recipe_state: 0 });

    await assert.rejects(() => service.researchRestaurantDish(''), /研发需要 dishId/);
    assert.deepEqual(calls.methods, []);
});

test('加速研发：研发中时发 SpeedUpRecipeResearch（带 count），回新的 endAtMs 与消耗', async () => {
    const { service, calls } = await createService({
        recipe_state: 4,
        research_progress: { start_at_ms: 1798430800000, duration_ms: 3600000, end_at_ms: 1798434400000 },
    });

    const result = await service.speedUpRestaurantResearch(DISH_ID, 2);

    assert.equal(calls.speedUp, 1);
    assert.equal(calls.speedUpCount, 2, 'count 要原样传给服务端');
    assert.equal(result.skipped, false);
    assert.equal(result.count, 2);
    assert.equal(result.research.endAtMs, '1798432000000');
    assert.equal(result.costs[0].id, '1035');
});

test('加速研发：不在研发中 / 已学会直接 skipped，不发协议', async () => {
    const idle = await createService({ recipe_state: 0 });
    const r1 = await idle.service.speedUpRestaurantResearch(DISH_ID, 1);
    assert.equal(idle.calls.speedUp, 0);
    assert.equal(r1.skipped, true);
    assert.match(String(r1.reason), /不在研发中/);

    const mastered = await createService({ recipe_state: 2 });
    const r2 = await mastered.service.speedUpRestaurantResearch(DISH_ID, 1);
    assert.equal(mastered.calls.speedUp, 0);
    assert.equal(r2.skipped, true);
    assert.match(String(r2.reason), /已经学会/);
});

test('菜谱 DTO：state 语义按枚举翻译（learned/researching/researchable），不再把 state>0 都当已学会', async () => {
    const types = await buildTypes();
    const { createRestaurantService } = require('../dist/services/restaurant');
    const service = createRestaurantService(createDeps(types, async (_service, method) => {
        if (method === 'GetAllRecipeProgress') {
            return {
                body: encode(types, 'RestaurantRecipeProgressOverview', {
                    cuisine_id: 1,
                    recipes: {
                        1901001: { dish_id: 1901001, recipe_state: 2 },
                        1901002: { dish_id: 1901002, recipe_state: 1 },
                        1901003: { dish_id: 1901003, recipe_state: 3 },
                        1901004: {
                            dish_id: 1901004,
                            recipe_state: 4,
                            research_progress: { start_at_ms: 1, duration_ms: 2, end_at_ms: 3 },
                        },
                        1901005: { dish_id: 1901005, recipe_state: 0 },
                        1904004: { dish_id: 1904004, recipe_state: 0 },
                    },
                }),
            };
        }
        return { body: Buffer.alloc(0) };
    }));

    const dto = await service.getRestaurantRecipes();
    const rows = dto.groups.flatMap(group => group.recipes);
    const pick = id => rows.find(row => row.dishId === id);

    assert.equal(pick('1901001').learned, true, 'MASTERED(2) 才是已学会');
    assert.equal(pick('1901002').learned, false, 'RESEARCHABLE(1) 不是已学会');
    assert.equal(pick('1901002').researchable, true, 'RESEARCHABLE(1) 可研发');
    assert.equal(pick('1901003').learned, false, 'LEVEL_LOCKED(3) 不是已学会');
    assert.equal(pick('1901003').researchable, false);
    assert.equal(pick('1901004').learned, false, 'RESEARCHING(4) 不是已学会');
    assert.equal(pick('1901004').researching, true);
    assert.equal(pick('1901004').researchable, false, '研发中不能再研发');
    assert.equal(pick('1901005').researchable, true, '当前菜系 state=0 且有研发配方 → 可研发');
    assert.equal(pick('1904004').researchable, false, '非当前菜系 state=0 不可研发');
    assert.equal(pick('1900001').researchable, false, '通用配餐没有 research_cost，不可研发');
    assert.ok(pick('1901005').researchTimeMs > 0, '研发时长来自配置 study_time_ms');
});

test('菜谱 DTO：结算后残留的清零 research_progress（end_at_ms=0）不算研发中', async () => {
    const types = await buildTypes();
    const { createRestaurantService } = require('../dist/services/restaurant');
    const service = createRestaurantService(createDeps(types, async (_service, method) => {
        if (method === 'GetAllRecipeProgress') {
            return {
                body: encode(types, 'RestaurantRecipeProgressOverview', {
                    cuisine_id: 1,
                    recipes: {
                        // 实测 1903009 研发到点结算后的形态：state 已变 2，research_progress 留着清零。
                        1903009: {
                            dish_id: 1903009,
                            recipe_state: 2,
                            research_progress: { start_at_ms: 0, duration_ms: 0, end_at_ms: 0, popup_unshown: true },
                        },
                        // 结算前后但仍留着旧 end_at_ms 的中间态：仍算研发中，research 保留。
                        1901004: {
                            dish_id: 1901004,
                            recipe_state: 4,
                            research_progress: { start_at_ms: 1, duration_ms: 2, end_at_ms: 1798434400000 },
                        },
                    },
                }),
            };
        }
        return { body: Buffer.alloc(0) };
    }));

    const dto = await service.getRestaurantRecipes();
    const rows = dto.groups.flatMap(group => group.recipes);
    const pick = id => rows.find(row => row.dishId === id);

    assert.equal(pick('1903009').learned, true);
    assert.equal(pick('1903009').researching, false, '已学会 + 清零 research_progress 不算研发中');
    assert.equal(pick('1903009').research, null, '清零的 research_progress 不往 DTO 透出');
    assert.equal(pick('1901004').researching, true, 'end_at_ms>0 的研发中照常识别');
    assert.equal(pick('1901004').research.endAtMs, '1798434400000');
});

test('自动试配：ResearchRecipe 回 1054208 时先揭示配方再试配，匹配后自动重发研发', async () => {
    const { service, calls } = await createService({
        recipe_state: 1,
        trial_progress: { fail_count: 0, can_reveal: true, ingredient_ids: [] },
    }, { trialRequired: true });

    const result = await service.researchRestaurantDish(DISH_ID);

    assert.equal(calls.reveal, 1, '没有已揭示配方时要先 RevealRecipe');
    assert.equal(calls.trial, 1, '要发一次 TrialRecipe');
    assert.deepEqual(calls.trialIngredients, ['1070002', '40066'], '试配用揭示出来的配方食材');
    assert.equal(calls.research, 2, '第一次 1054208 被拦，试配成功后再发一次 ResearchRecipe');
    assert.equal(result.skipped, false);
    assert.equal(result.trialed, true);
    assert.equal(result.trial.matched, true);
    assert.equal(result.trial.revealed, true);
    assert.equal(result.costs[0].id, '1034', '揭示配方的消耗一并回传');
    assert.equal(result.research.endAtMs, '1798434400000');
});

test('自动试配：trial_progress 已带 ingredient_ids 时不再 RevealRecipe，直接试配后重发研发', async () => {
    const { service, calls } = await createService({
        recipe_state: 1,
        trial_progress: { fail_count: 0, can_reveal: false, ingredient_ids: [1070002, 40066] },
    }, { trialRequired: true });

    const result = await service.researchRestaurantDish(DISH_ID);

    assert.equal(calls.reveal, 0, '已知配方食材就不要重复揭示（省钱）');
    assert.equal(calls.trial, 1);
    assert.deepEqual(calls.trialIngredients, ['1070002', '40066']);
    assert.equal(calls.research, 2);
    assert.equal(result.skipped, false);
    assert.equal(result.trialed, true);
});

test('自动试配：试配未匹配时不重发研发，返回 skipped 并说明原因', async () => {
    const { service, calls } = await createService({
        recipe_state: 1,
        trial_progress: { fail_count: 0, can_reveal: true, ingredient_ids: [] },
    }, { trialRequired: true, trialMatched: false });

    const result = await service.researchRestaurantDish(DISH_ID);

    assert.equal(calls.reveal, 1);
    assert.equal(calls.trial, 1);
    assert.equal(calls.research, 1, '试配没成功就不再打 ResearchRecipe');
    assert.equal(result.skipped, true);
    assert.match(String(result.reason), /试配未匹配/);
});

test('自动试配：非 1054208 的业务错误（如金币不足）原样抛出，不误触发试配', async () => {
    const types = await buildTypes();
    const { createRestaurantService } = require('../dist/services/restaurant');
    let trials = 0;
    const service = createRestaurantService(createDeps(types, async (_service, method) => {
        if (method === 'GetAllRecipeProgress') {
            return {
                body: encode(types, 'RestaurantRecipeProgressOverview', {
                    cuisine_id: 1,
                    recipes: { [DISH_ID]: { dish_id: DISH_ID, recipe_state: 1 } },
                }),
            };
        }
        if (method === 'ResearchRecipe') {
            throw Object.assign(new Error('ResearchRecipe 错误: code=1000019 美食金币不足'), { code: 1000019 });
        }
        if (method === 'TrialRecipe') trials += 1;
        return { body: Buffer.alloc(0) };
    }));

    await assert.rejects(() => service.researchRestaurantDish(DISH_ID), /美食金币不足/);
    assert.equal(trials, 0, '金币不足不该白跑一趟试配');
});

// 试配探测的磁盘记录（F-20）：种类数与已试组合写在 FARM_DATA_DIR 下，必须跨轮存活。
function probeFile() {
    return path.join(process.env.FARM_DATA_DIR, 'restaurant-trial-probe.json');
}

function readProbe() {
    return JSON.parse(fs.readFileSync(probeFile(), 'utf8'));
}

function clearProbe() {
    try { fs.rmSync(probeFile(), { force: true }); } catch { /* 不存在就无所谓 */ }
}

test('自动试配：1054209 逐级退格（4→3→2→1）后命中，且组合只从该菜自己的食材池里取', async () => {
    clearProbe();
    const pool = ['40001', '40002', '40003', '40004'];
    const { service, calls } = await createService({
        recipe_state: 1,
        trial_progress: { fail_count: 0, can_reveal: true, ingredient_ids: [] },
    }, {
        trialRequired: true,
        revealIngredients: pool,
        // 服务端只认 1 种食材：≥2 种一律回「试配食材种类数错误」
        trialReject: ids => ids.length >= 2,
    });

    const result = await service.researchRestaurantDish(DISH_ID);

    assert.deepEqual(calls.trials.map(ids => ids.length), [4, 3, 2, 1], '被拒一次只退一格，同一轮里继续按小规模试');
    assert.equal(calls.research, 2, '试配命中后重发 ResearchRecipe');
    assert.equal(result.trial.matched, true);
    assert.equal(result.trial.requiredCount, 1);
    // 池外食材不作为候选：提交的每个 id 都必须来自揭示出来的这份池子
    for (const ids of calls.trials) {
        for (const id of ids) assert.ok(pool.includes(id), `${id} 不在该菜谱的食材池里`);
    }
    // 命中后清掉探测记录，下次这道菜不用再猜
    const probe = readProbe();
    assert.equal(probe.dishes[DISH_ID], undefined);
});

test('自动试配：单轮封顶 8 次，种类数与已试组合落盘，下一轮从记下的种类数接着探', async () => {
    clearProbe();
    const pool = ['40001', '40002', '40003', '40004', '40005', '40006'];
    const options = {
        trialRequired: true,
        revealIngredients: pool,
        trialReject: ids => ids.length >= 2,   // ≥2 种都算种类数错
        trialMatched: false,                    // 1 种也不匹配：这一轮必须打到封顶
    };

    const first = await createService({
        recipe_state: 1,
        trial_progress: { fail_count: 0, can_reveal: true, ingredient_ids: [] },
    }, options);
    const firstResult = await first.service.researchRestaurantDish(DISH_ID);

    assert.equal(first.calls.trial, 8, '单轮最多 8 次试配（旧实现写死 3，一轮组合都探不完）');
    assert.equal(firstResult.skipped, true);
    assert.match(String(firstResult.reason), /本轮试了 8 次/);

    // 学到的种类数 + 已试组合必须落盘（否则每轮都从池子大小重新撞 1054209）
    const probe = readProbe();
    assert.equal(probe.dishes[DISH_ID].requiredCount, 1, '被 1054209 拒到 1 种就要记住 1 种');
    assert.ok(probe.dishes[DISH_ID].tried.length >= 6, '试过的组合也要记住，下轮跳过');
    const tried = new Set(probe.dishes[DISH_ID].tried);

    // 下一轮：新服务实例（等价 worker 重启），第一手就该是「记下的种类数」，而不是再按 6 种撞一次错
    const second = await createService({
        recipe_state: 1,
        trial_progress: { fail_count: 0, can_reveal: false, ingredient_ids: pool },
    }, options);
    const secondResult = await second.service.researchRestaurantDish(DISH_ID);

    assert.ok(second.calls.trials.length > 0, '还有没试过的组合就该接着试');
    assert.equal(second.calls.trials[0].length, 1, '第一手用记下的 1 种，不再从池子大小 6 种重来');
    assert.ok(second.calls.trials.length <= 8, '单轮依然不超过 8 次');
    for (const ids of second.calls.trials) {
        assert.ok(!tried.has([...ids].sort().join(',')), `已试过的组合 ${ids.join(',')} 不该重复提交`);
    }
    assert.equal(secondResult.skipped, true, '这一轮还是没匹配，就该 skipped 而不是凭空成功');
    assert.match(String(secondResult.reason), /试配未匹配/);
});
