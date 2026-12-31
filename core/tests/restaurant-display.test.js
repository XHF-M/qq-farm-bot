const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const protobuf = require('protobufjs');

// 餐厅面板的展示口径回归锁（2026-12-28）：
//   1. 出餐槽位要把「未解锁」的槽位也画出来（服务端只回已解锁的，配置表有 6 个）
//   2. 家具库存的 proto 是 repeated Furniture（instance_id/item_id/skin.skin_id），
//      没有 furniture_id / skin_id / count —— 按 item_id 聚合才是对的
//   3. 偷学的三个计数（可召回 / 待交学费 / 可曝光）判定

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

test('出餐槽位：服务端只回已解锁槽位时，配置里的 6 个槽位要全部展示，未解锁不带菜', async () => {
    const types = await buildTypes();
    const { createRestaurantService } = require('../dist/services/restaurant');
    const service = createRestaurantService(createDeps(types, async (_service, method) => {
        if (method === 'GetRestaurant') {
            return {
                body: encode(types, 'RestaurantGetRestaurantReply', {
                    restaurant: {
                        status: 2,
                        profile: { name: '测试餐厅', level: 1, exp: 0 },
                        dish_slots: {
                            main_slot: [{ slot_id: 1, unlocked: true, slot_type: 1, dish_id: 1900402, remaining: 10, capacity: 40 }],
                        },
                    },
                }),
            };
        }
        return { body: encode(types, 'RestaurantRecipeProgressOverview', {}) };
    }));

    const dto = await service.getRestaurantActivity();
    const slots = dto.dishSlots.all;
    assert.equal(slots.length, 6, '6 个槽位都要出现');
    assert.equal(dto.dishSlots.totalCount, 6);
    assert.equal(dto.dishSlots.unlockedCount, 1);

    const map = new Map(slots.map(slot => [slot.slotId, slot]));
    assert.equal(map.get('1').unlocked, true);
    assert.equal(map.get('1').remaining, '10');
    assert.equal(map.get('1').capacity, '40');

    const locked = slots.filter(slot => slot.slotId !== '1');
    assert.equal(locked.length, 5);
    for (const slot of locked) {
        assert.equal(slot.unlocked, false, `槽位 ${slot.slotId} 应为未解锁`);
        assert.equal(slot.dishId, '0');
        assert.equal(slot.remaining, '0');
    }
    // 解锁等级来自 RSTRestaurantDishSlot：1 号主餐 Lv1、2 号主餐 Lv10、3 号主餐 Lv30、
    // 4 号配餐 Lv2、5 号配餐 Lv20、6 号配餐 Lv40。
    assert.equal(map.get('2').unlockLevel, 10);
    assert.equal(map.get('3').unlockLevel, 30);
    assert.equal(map.get('4').unlockLevel, 2);
    assert.equal(map.get('5').unlockLevel, 20);
    assert.equal(map.get('6').unlockLevel, 40);
    // 主餐在前、配餐在后
    assert.deepEqual(slots.slice(0, 3).map(slot => slot.slotId), ['1', '2', '3']);
    assert.deepEqual(slots.slice(3).map(slot => slot.slotId), ['4', '5', '6']);
});

test('家具库存：按 item_id 聚合，同家具多皮肤合并成一条并统计件数', async () => {
    const types = await buildTypes();
    const { createRestaurantService } = require('../dist/services/restaurant');
    const service = createRestaurantService(createDeps(types, async (_service, method) => {
        if (method === 'GetRestaurant') {
            return {
                body: encode(types, 'RestaurantGetRestaurantReply', {
                    restaurant: { status: 2, profile: { name: '测试餐厅', level: 12, exp: 0 } },
                }),
            };
        }
        if (method === 'GetBuildInventory') {
            return {
                body: encode(types, 'RestaurantGetBuildInventoryReply', {
                    furnitures: [
                        { instance_id: 11, item_id: 18010001, level: 1, skin: { skin_id: 180100010001 } },
                        { instance_id: 12, item_id: 18010001, level: 2, skin: { skin_id: 180100010001 } },
                        { instance_id: 13, item_id: 18010001, level: 1, skin: { skin_id: 180100010006 } },
                        { instance_id: 14, item_id: 18020001, level: 1, skin: { skin_id: 180200010001 } },
                    ],
                    skin_ids: [180100010001, 180100010006, 180200010001],
                }),
            };
        }
        return { body: Buffer.alloc(0) };
    }));

    const result = await service.getRestaurantBuild();
    const stock = result.inventory.furnitures;
    assert.equal(stock.length, 2, '4 个实例 → 2 种家具');
    assert.equal(result.inventory.totalCount, 4);
    assert.deepEqual(result.inventory.skinIds, ['180100010001', '180100010006', '180200010001']);

    const table = stock.find(row => row.furnitureId === '18010001');
    assert.equal(table.count, 3);
    assert.equal(table.skins.length, 2, '两种皮肤');
    assert.equal(table.skins.find(skin => skin.skinId === '180100010001').count, 2);
    assert.equal(table.skins.find(skin => skin.skinId === '180100010006').count, 1);
    assert.equal(table.furnitureType, '桌椅', '配置里的家具类型名');

    const other = stock.find(row => row.furnitureId === '18020001');
    assert.equal(other.count, 1);

    // 图鉴要「显示得全」：每件家具带出皮肤表里的全部皮肤（不止 defaultSkins）
    const catalogRow = result.catalog.furniture.find(item => String(item.id) === '18010001');
    assert.ok(Array.isArray(catalogRow.skins));
    assert.ok(catalogRow.skins.length > (catalogRow.defaultSkins || []).length, '皮肤数应多于 defaultSkins');
    assert.ok(result.catalog.furnitureSkinSets.length >= 1, '皮肤套装也要带出去');
});

test('菜谱：配置 450 道全量铺开，服务端只回当前菜系时其它菜系也要有行（图才画得出来）', async () => {
    const types = await buildTypes();
    const { createRestaurantService } = require('../dist/services/restaurant');
    const service = createRestaurantService(createDeps(types, async (_service, method) => {
        if (method === 'GetAllRecipeProgress') {
            return {
                body: encode(types, 'RestaurantRecipeProgressOverview', {
                    cuisine_id: 1,
                    cuisine_changes_used: 2,
                    recipes: {
                        1901001: { dish_id: 1901001, recipe_state: 2, proficiency: 5 },
                        1901002: { dish_id: 1901002, recipe_state: 0, proficiency: 0 },
                    },
                }),
            };
        }
        return { body: Buffer.alloc(0) };
    }));

    const dto = await service.getRestaurantRecipes();
    // 8 个菜系 + 50 道不分菜系的配餐（cuisineId=0）
    assert.equal(dto.groups.length, 9, '8 个菜系 + 通用配餐');
    assert.equal(dto.groups[dto.groups.length - 1].cuisineId, '0', '通用配餐排最后');
    assert.equal(dto.groups[dto.groups.length - 1].name, '通用配餐');
    assert.equal(dto.dishTotal, 450);
    const total = dto.groups.reduce((sum, group) => sum + group.recipes.length, 0);
    assert.equal(total, dto.dishTotal, '每个菜系的行数加起来等于配置菜品数');

    const sichuan = dto.groups.find(group => group.cuisineId === '1');
    assert.equal(sichuan.isCurrent, true);
    assert.equal(sichuan.ownedCount, 2);
    assert.equal(sichuan.learnedCount, 1);

    const learned = sichuan.recipes.find(row => row.dishId === '1901001');
    assert.equal(learned.hasProgress, true);
    assert.equal(learned.learned, true);

    const fresh = sichuan.recipes.find(row => row.dishId === '1901003');
    assert.equal(fresh.hasProgress, false, '没有进度的菜要标出来');
    assert.equal(fresh.learned, false);
    assert.ok(fresh.name, '菜名来自配置');
    assert.ok(fresh.icon, '图标路径来自配置');
    assert.ok(Number(fresh.unlockLevel) >= 1, '解锁等级从 cond 解析');

    // 其它菜系服务端一条不回，但菜谱页也要铺满（否则切过去一片空白）
    for (const group of dto.groups.filter(item => item.cuisineId !== '1')) {
        assert.ok(group.recipes.length > 0, `${group.name} 要有菜谱行`);
        assert.ok(group.recipes.every(row => row.hasProgress === false));
    }

    // 排序：行按 dishId 升序
    const ids = sichuan.recipes.map(row => Number(row.dishId));
    assert.deepEqual(ids, [...ids].sort((a, b) => a - b));

    // 配料字典整份带出去（78 个），前端按 iconSource 取不同目录
    assert.equal(dto.ingredients.length, 78);
});

test('菜谱配料：辅料走 restaurant-assets，作物/牧场产物走 game-config 种子图', async () => {
    const types = await buildTypes();
    const { createRestaurantService } = require('../dist/services/restaurant');
    const service = createRestaurantService(createDeps(types, async (_service, method) => {
        if (method === 'GetAllRecipeProgress') {
            return {
                body: encode(types, 'RestaurantRecipeProgressOverview', {
                    cuisine_id: 1,
                    recipes: {
                        1901002: {
                            dish_id: 1901002,
                            recipe_state: 0,
                            trial_progress: {
                                fail_count: 2,
                                can_reveal: false,
                                ingredient_ids: [1999001, 40002],
                            },
                        },
                    },
                }),
            };
        }
        return { body: Buffer.alloc(0) };
    }));

    const dto = await service.getRestaurantRecipes();
    const dish = dto.groups
        .flatMap(group => group.recipes)
        .find(row => row.dishId === '1901002');
    assert.ok(dish.trial, '有试做进度');
    assert.equal(dish.trial.ingredients.length, 2);

    const pepper = dish.trial.ingredients.find(item => item.ingredientId === '1999001');
    assert.equal(pepper.name, '花椒');
    assert.equal(pepper.iconSource, 'restaurant', '辅料图在 texure/shicai，走 restaurant-assets');

    const radish = dish.trial.ingredients.find(item => item.ingredientId === '40002');
    assert.equal(radish.name, '白萝卜');
    assert.equal(radish.iconSource, 'game-config', '作物图走种子图库');
});

test('偷学：可召回 / 待交学费 / 可曝光 三个计数按记录实际值判定', async () => {
    const types = await buildTypes();
    const { createRestaurantService } = require('../dist/services/restaurant');
    const now = 1798430800;
    const service = createRestaurantService(createDeps(types, async (_service, method) => {
        if (method === 'GetStudyDispatches') {
            return {
                body: encode(types, 'RestaurantGetStudyDispatchesReply', {
                    records: [
                        // recall_ready_at 已过 → 可召回
                        { dispatch_id: 1, host_gid: 9001, dish_id: 1900402, learned_sec: 3600, plan_study_sec: 3600, recall_ready_at: now - 10 },
                        // recall_ready_at 还没到、也没学满 → 不可召回
                        { dispatch_id: 2, host_gid: 9002, dish_id: 1900403, learned_sec: 60, plan_study_sec: 3600, recall_ready_at: now + 600 },
                        // 还在学但已攒了待结算熟练度 → 唯一该交学费的一条（F-17）
                        { dispatch_id: 3, host_gid: 9003, dish_id: 1900404, state: 1, learned_sec: 60, plan_study_sec: 3600, recall_ready_at: now + 600, pending_proficiency: 5 },
                        // 已学完（DONE）且到召回点 → 交给 RecallStudy 结算，不再进待交学费
                        { dispatch_id: 4, host_gid: 9004, dish_id: 1900405, state: 2, learned_sec: 3600, plan_study_sec: 3600, recall_ready_at: now - 10, pending_proficiency: 4 },
                        // 已结算（SETTLED）→ 既不可召回也不算待交学费，避免每轮巡查刷失败日志
                        { dispatch_id: 5, host_gid: 9005, dish_id: 1900406, state: 3, learned_sec: 3600, plan_study_sec: 3600, recall_ready_at: now - 10, pending_proficiency: 3 },
                    ],
                }),
            };
        }
        if (method === 'GetHostLearners') {
            return {
                body: encode(types, 'RestaurantGetHostLearnersReply', {
                    learners: [
                        {
                            learner: {
                                profile: { gid: 8001, name: '好友A' },
                                dispatch_id: 21, dish_id: 1900402, learned_sec: 100, plan_study_sec: 3600,
                                can_expose: true, pending_proficiency: 8,
                            },
                            payable_tuition: { id: '1034', count: '120' },
                        },
                        {
                            learner: {
                                profile: { gid: 8002, name: '好友B' },
                                dispatch_id: 22, dish_id: 1900403, learned_sec: 10, plan_study_sec: 3600,
                                can_expose: false, pending_proficiency: 0,
                            },
                        },
                    ],
                }),
            };
        }
        return { body: Buffer.alloc(0) };
    }));

    const study = await service.getRestaurantStudy();
    assert.equal(study.dispatches.length, 5);
    assert.equal(study.recallingCount, 2, '到召回点的两条（含 state=2 已学完）');
    assert.equal(study.dispatches[0].canRecall, true);
    assert.equal(study.dispatches[1].canRecall, false);
    assert.equal(study.dispatches[3].canRecall, true, 'state=2 已学完到点仍走召回结算');
    assert.equal(study.dispatches[4].canRecall, false, 'state=3 已结算不再召回');
    assert.ok(study.dispatches[0].dishName, '菜品名要按配置补出来');

    assert.equal(study.learners.length, 2);
    assert.equal(study.exposableCount, 1);
    // F-17：待交学费按「我在学的 dispatch」算，learners 的 payable_tuition 是待收学费，不能再计入。
    assert.equal(study.payableCount, 1, '只有 dispatch 3 是「待交学费」');
    assert.deepEqual(study.learners.map(l => l.payableTuition && l.payableTuition.count), ['120', null],
        '待收学费仍保留给 learners 展示，但不参与 payableCount');
    assert.equal(study.learners[0].learnerName, '好友A');
    assert.equal(study.learners[0].payableTuition.count, '120');
});

// ---- 2026-12-31：离线结算 / 营业预测按 proto 真实字段解（旧 DTO 读的是不存在的字段） ----

test('离线结算与营业预测：按 proto 字段解，不再出现 claimed / durationMs / forecast_coin 假值', async () => {
    const types = await buildTypes();
    const { createRestaurantService } = require('../dist/services/restaurant');
    const service = createRestaurantService(createDeps(types, async (_service, method) => {
        if (method === 'GetRestaurant') {
            return {
                body: encode(types, 'RestaurantGetRestaurantReply', {
                    restaurant: {
                        status: 2,
                        profile: { name: '测试餐厅', level: 12, exp: 0 },
                        offline_settlement: {
                            offline_seconds: 600,
                            started_at_ms: 1798430000000,
                            main_sold_count: 12,
                            side_sold_count: 9,
                            coin: 3456,
                            exp: 78,
                        },
                        business_forecast: {
                            sell_out_at_ms: 1798434400000,
                            coin_per_hour: 12000,
                            exp_per_hour: 300,
                            orders_per_hour: 240,
                        },
                    },
                }),
            };
        }
        return { body: encode(types, 'RestaurantRecipeProgressOverview', {}) };
    }));

    const dto = await service.getRestaurantActivity();
    assert.deepEqual(dto.offlineSettlement, {
        offlineSeconds: 600,
        startedAtMs: '1798430000000',
        mainSoldCount: 12,
        sideSoldCount: 9,
        coin: '3456',
        exp: '78',
    });
    assert.equal(dto.offlineSettlement.claimed, undefined, 'proto 没有 claimed，不能再编一个');
    assert.equal(dto.offlineSettlement.durationMs, undefined);
    assert.deepEqual(dto.forecast, {
        sellOutAtMs: '1798434400000',
        coinPerHour: '12000',
        expPerHour: '300',
        ordersPerHour: '240',
    });
    assert.equal(dto.forecast.forecastCoin, undefined);
});

test('自动化快照：离线结算有内容才算 hasOfflineSettlement，全 0 空壳不算', async () => {
    const types = await buildTypes();
    const { createRestaurantService } = require('../dist/services/restaurant');
    let settlement = {
        offline_seconds: 300,
        started_at_ms: 1798430000000,
        main_sold_count: 3,
        side_sold_count: 2,
        coin: 500,
        exp: 10,
    };
    const service = createRestaurantService(createDeps(types, async (_service, method) => {
        if (method === 'GetRestaurant') {
            return {
                body: encode(types, 'RestaurantGetRestaurantReply', {
                    restaurant: { status: 2, profile: { name: '测试餐厅', level: 12, exp: 0 }, offline_settlement: settlement },
                }),
            };
        }
        return { body: encode(types, 'RestaurantRecipeProgressOverview', {}) };
    }));

    const withValue = await service.getRestaurantAutomationSnapshot();
    assert.equal(withValue.hasOfflineSettlement, true);

    settlement = { offline_seconds: 0, started_at_ms: 0, main_sold_count: 0, side_sold_count: 0, coin: 0, exp: 0 };
    const emptyShell = await service.getRestaurantAutomationSnapshot();
    assert.equal(emptyShell.hasOfflineSettlement, false);
});

test('自动化快照：开启自动雇佣时 coin 读背包美食金币（profile.coin 恒为 0）', async () => {
    const types = await buildTypes();
    const { createRestaurantService } = require('../dist/services/restaurant');
    const deps = createDeps(types, async (_service, method) => {
        if (method === 'GetRestaurant') {
            return {
                body: encode(types, 'RestaurantGetRestaurantReply', {
                    restaurant: { status: 2, profile: { name: '测试餐厅', level: 12, exp: 0, coin: 0 } },
                }),
            };
        }
        return { body: encode(types, 'RestaurantRecipeProgressOverview', {}) };
    });
    deps.getBag = async () => ({});
    deps.getBagItems = () => [{ item_id: '1034', count: '996714' }];
    const service = createRestaurantService(deps);

    const withHire = await service.getRestaurantAutomationSnapshot({ hire: true });
    assert.equal(withHire.coin, '996714', '自动雇佣预算要读背包美食金币');

    const withoutHire = await service.getRestaurantAutomationSnapshot();
    assert.equal(withoutHire.coin, '0', '没开自动雇佣不额外读背包');
});
