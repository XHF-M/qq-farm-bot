// 策略换菜（二期）纯函数回归锁：
//   1. lowestPriceSlot：每类只换售价最低的槽（同价取经验低、再按槽位号），空槽按售价 0 优先，未解锁槽不参与；
//   2. planDishSwaps：按策略（level/exp/profit/preferred）从已掌握未上架的菜里挑，不比当前强不换；
//   3. 库存护栏：目标槽旧菜还有库存（remaining > 0）不换，进 waiting；
//   4. preferred：指定菜单独处理（不比当前强），指定菜不可用时走 fallback（none = 不换）。
const test = require('node:test');
const assert = require('node:assert/strict');

const { planDishSwaps, lowestPriceSlot, dishMeta } = require('../dist/services/restaurant/dish-policy');

function slot(slotId, slotType, dishId, remaining = '0', extra = {}) {
    return { slotId: String(slotId), slotType, unlocked: true, dishId: String(dishId), remaining: String(remaining), ...extra };
}

test('lowestPriceSlot：同类型里取售价最低的槽，同价取经验更低 / 槽位更小', () => {
    // 1901002 四川泡菜 Lv3 卖 24；1901003 麻辣萝卜干 Lv5 卖 40
    const slots = [
        slot(1, 1, 1901003),
        slot(2, 1, 1901002),
        slot(5, 2, 1900402),
    ];
    assert.equal(lowestPriceSlot(slots, 1).slotId, '2', '卖 24 的槽比卖 40 的槽优先');
    assert.equal(lowestPriceSlot(slots, 2).slotId, '5');

    // 同价同经验（不同菜系）：按槽位号小的优先
    const samePrice = [
        slot(1, 1, 1901002),
        slot(2, 1, 1901002),
    ];
    assert.equal(lowestPriceSlot(samePrice, 1).slotId, '1');
});

test('lowestPriceSlot：已解锁空槽按售价 0 排最前（优先填空槽），未解锁槽不参与', () => {
    const slots = [
        slot(1, 1, 1901003),
        slot(3, 1, 0),
        { slotId: '2', slotType: 1, unlocked: false, dishId: '0', remaining: '0' },
    ];
    assert.equal(lowestPriceSlot(slots, 1).slotId, '3', '空槽优先于有菜槽');
});

test('planDishSwaps：level 策略替换每类最低价槽，必须比当前槽位菜更强才换', () => {
    // 当前主餐最低价槽 1 = 四川泡菜（Lv3 卖 24）；已学会未上架 麻辣白菜 Lv7 卖 57
    const plan = planDishSwaps({
        slots: [
            slot(1, 1, 1901002),
            slot(2, 1, 1901003),
            slot(5, 2, 1900402),
        ],
        learned: [{ dishId: '1901004', dishTypeCode: 1, unlockLevel: 7 }],
        level: 20,
        strategy: 'level',
    });
    assert.equal(plan.decisions.length, 1);
    assert.equal(plan.decisions[0].kind, 1);
    assert.equal(plan.decisions[0].slotId, '1');
    assert.equal(plan.decisions[0].currentDishId, '1901002');
    assert.equal(plan.decisions[0].replacementDishId, '1901004');
    assert.equal(plan.decisions[0].reason, '等级优先');
    assert.deepEqual(plan.waiting, []);
});

test('planDishSwaps：候选不比当前槽位菜强时不换', () => {
    // 最低价槽 1 已是 Lv5 的 1901003，候选只有更弱的 Lv3 1901002
    const plan = planDishSwaps({
        slots: [
            slot(1, 1, 1901003),
            slot(2, 1, 1901004),
        ],
        learned: [{ dishId: '1901002', dishTypeCode: 1, unlockLevel: 3 }],
        level: 20,
        strategy: 'level',
    });
    assert.deepEqual(plan.decisions, []);
    assert.deepEqual(plan.waiting, []);
});

test('planDishSwaps：库存护栏——目标槽旧菜还有库存时不换，进 waiting', () => {
    const plan = planDishSwaps({
        slots: [slot(1, 1, 1901002, 10)],
        learned: [{ dishId: '1901004', dishTypeCode: 1, unlockLevel: 7 }],
        level: 20,
        strategy: 'level',
    });
    assert.deepEqual(plan.decisions, []);
    assert.equal(plan.waiting.length, 1);
    assert.equal(plan.waiting[0].slotId, '1');
    assert.equal(plan.waiting[0].dishId, '1901002');
    assert.equal(plan.waiting[0].remaining, 10);
});

test('planDishSwaps：等级不够 / 已占用的菜不作为候选', () => {
    const slots = [slot(1, 1, 1901002), slot(2, 1, 1901003)];
    // 餐厅等级 4 时，Lv7 的 1901004 不能上
    const tooHigh = planDishSwaps({
        slots,
        learned: [{ dishId: '1901004', dishTypeCode: 1, unlockLevel: 7 }],
        level: 4,
        strategy: 'level',
    });
    assert.deepEqual(tooHigh.decisions, []);
    // 已在槽上的菜不算候选（传进来也会被占用集合过滤掉）
    const occupied = planDishSwaps({
        slots,
        learned: [{ dishId: '1901003', dishTypeCode: 1, unlockLevel: 5 }],
        level: 20,
        strategy: 'level',
    });
    assert.deepEqual(occupied.decisions, []);
});

test('planDishSwaps：exp / profit 策略按对应维度给最高分的菜', () => {
    // 1901004 麻辣白菜 Lv7 卖57 成本25 经验113；1901005 虎皮青椒 Lv9 卖75 成本33 经验117
    const slots = [slot(1, 1, 1901002)];
    for (const strategy of ['exp', 'profit', 'level']) {
        const plan = planDishSwaps({
            slots,
            learned: [
                { dishId: '1901004', dishTypeCode: 1, unlockLevel: 7 },
                { dishId: '1901005', dishTypeCode: 1, unlockLevel: 9 },
            ],
            level: 20,
            strategy,
        });
        assert.equal(plan.decisions[0].replacementDishId, '1901005', `${strategy} 应选 1901005`);
    }
    assert.equal(dishMeta('1901004').exp, 113);
    assert.equal(dishMeta('1901005').exp, 117);
    assert.equal(dishMeta('1901005').price - dishMeta('1901005').cost, 42);
});

test('planDishSwaps：preferred 指定主菜单独生效（不比较强度），指定配餐为 0 表示配餐不换', () => {
    // 主餐槽已是更强的 1901005（Lv9），指定菜 1901002（Lv3 四川泡菜）仍按用户指定换上；配餐槽不动
    const plan = planDishSwaps({
        slots: [slot(1, 1, 1901005), slot(5, 2, 1900402)],
        learned: [
            { dishId: '1901002', dishTypeCode: 1, unlockLevel: 3 },
            { dishId: '1900403', dishTypeCode: 2, unlockLevel: 6 },
        ],
        level: 20,
        strategy: 'preferred',
        fallbackStrategy: 'level',
        mainDish: '1901002',
        sideDish: '0',
    });
    assert.equal(plan.decisions.length, 1);
    assert.equal(plan.decisions[0].replacementDishId, '1901002');
    assert.equal(plan.decisions[0].reason, '指定菜品');
    assert.equal(plan.decisions[0].slotId, '1');
});

test('planDishSwaps：指定菜不可用时按 fallback 处理（none = 保留当前槽位，level = 按等级选）', () => {
    // 指定主菜 1909999 没学过；候选只有 1901004（更强）
    const input = {
        slots: [slot(1, 1, 1901002)],
        learned: [{ dishId: '1901004', dishTypeCode: 1, unlockLevel: 7 }],
        level: 20,
        strategy: 'preferred',
        mainDish: '1909999',
        sideDish: '0',
    };
    const none = planDishSwaps({ ...input, fallbackStrategy: 'none' });
    assert.deepEqual(none.decisions, []);
    const level = planDishSwaps({ ...input, fallbackStrategy: 'level' });
    assert.equal(level.decisions.length, 1);
    assert.equal(level.decisions[0].replacementDishId, '1901004');
    assert.equal(level.decisions[0].reason, '等级优先');
});

test('planDishSwaps：未知菜品（catalog 查不到）占着槽时不做该类替换，不猜次低价槽', () => {
    const plan = planDishSwaps({
        slots: [slot(1, 1, 9999999), slot(2, 1, 1901002)],
        learned: [{ dishId: '1901004', dishTypeCode: 1, unlockLevel: 7 }],
        level: 20,
        strategy: 'level',
    });
    assert.deepEqual(plan.decisions, []);
});

const { normalizeRestaurantSetting } = require('../dist/config/restaurant-automation');
const { normalizeAccountConfig, DEFAULT_ACCOUNT_CONFIG } = require('../dist/models/store/shared-state');

test('配置归一化：策略换菜 4 个参数键只接受合法值，非法抛 INVALID_CONFIG', () => {
    assert.equal(normalizeRestaurantSetting('restaurant_dish_strategy', 'exp'), 'exp');
    assert.equal(normalizeRestaurantSetting('restaurant_fallback_strategy', 'none'), 'none');
    assert.equal(normalizeRestaurantSetting('restaurant_main_dish', 1901004), 1901004);
    assert.equal(normalizeRestaurantSetting('restaurant_side_dish', 0), 0);
    for (const [key, value] of [
        ['restaurant_dish_strategy', 'fastest'],
        ['restaurant_dish_strategy', true],
        ['restaurant_fallback_strategy', 'preferred'],
        ['restaurant_main_dish', true],
        ['restaurant_main_dish', -1],
        ['restaurant_side_dish', 1.5],
        ['restaurant_side_dish', 'abc'],
    ]) {
        assert.throws(() => normalizeRestaurantSetting(key, value), err => err?.code === 'INVALID_CONFIG', `${key}=${String(value)} 应被拒`);
    }
});

test('配置归一化：账号配置里策略换菜 5 键有默认值，合法值留存，非法值回落默认', () => {
    const base = normalizeAccountConfig({}, DEFAULT_ACCOUNT_CONFIG).automation;
    assert.equal(base.restaurant_auto_select_dish, false);
    assert.equal(base.restaurant_dish_strategy, 'level');
    assert.equal(base.restaurant_fallback_strategy, 'none');
    assert.equal(base.restaurant_main_dish, 0);
    assert.equal(base.restaurant_side_dish, 0);

    const set = normalizeAccountConfig({
        automation: {
            restaurant_auto_select_dish: true,
            restaurant_dish_strategy: 'profit',
            restaurant_fallback_strategy: 'exp',
            restaurant_main_dish: 1901004,
            restaurant_side_dish: 1900402,
        },
    }, DEFAULT_ACCOUNT_CONFIG).automation;
    assert.equal(set.restaurant_auto_select_dish, true);
    assert.equal(set.restaurant_dish_strategy, 'profit');
    assert.equal(set.restaurant_fallback_strategy, 'exp');
    assert.equal(set.restaurant_main_dish, 1901004);
    assert.equal(set.restaurant_side_dish, 1900402);

    // 非法值回落默认，不能落成布尔 true/false
    const bad = normalizeAccountConfig({
        automation: {
            restaurant_dish_strategy: 'whatever',
            restaurant_fallback_strategy: '??',
            restaurant_main_dish: 'abc',
            restaurant_side_dish: true,
        },
    }, DEFAULT_ACCOUNT_CONFIG).automation;
    assert.equal(bad.restaurant_dish_strategy, 'level');
    assert.equal(bad.restaurant_fallback_strategy, 'none');
    assert.equal(bad.restaurant_main_dish, 0);
    assert.equal(bad.restaurant_side_dish, 0);
});
