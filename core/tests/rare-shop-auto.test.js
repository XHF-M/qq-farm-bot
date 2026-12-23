const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
    RARE_SHOP_CHECK_INTERVAL_MS,
    RARE_SHOP_AUTOMATION_KEYS,
    GOLD_ITEM_ID,
    DIAMOND_ITEM_ID,
    emptyState,
    slotKey,
    normalizeState,
    isRareShopAutomationEnabled,
    rareShopConfigChanged,
    isCurrencyAllowed,
    decideRareShopTick,
    checkRareShopTick,
} = require('../dist/services/rare-shop-auto');

const { getSystemDateKey } = require('../dist/utils/utils');

/** 对齐 commerce.getRareShop 的 DTO 形状（不是协议层的 decodeShop 输出）。 */
function shop(overrides = {}) {
    return {
        goods: [
            {
                index: 1,
                reward: { id: 21353, name: '紫薇种子', count: 1 },
                price: { id: GOLD_ITEM_ID, name: '金币', count: 40000, balance: 1_000_000 },
                remaining: 3, totalLimit: 3, available: true, affordable: true,
            },
            {
                index: 2,
                reward: { id: 29003, name: '稀有种子', count: 1 },
                price: { id: DIAMOND_ITEM_ID, name: '钻石', count: 12, balance: 999 },
                remaining: 1, totalLimit: 1, available: true, affordable: true,
            },
        ],
        ...overrides,
    };
}

function withTempState(run) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rare-shop-auto-'));
    const filePath = path.join(dir, 'state.json');
    try {
        return run(filePath);
    } finally {
        try { fs.unlinkSync(filePath); } catch { /* 未生成则忽略 */ }
        try { fs.rmdirSync(dir); } catch { /* 目录非空则忽略 */ }
    }
}

test('默认关闭：总开关、配置变更检测与轮询间隔', () => {
    assert.equal(isRareShopAutomationEnabled(), false);
    assert.equal(isRareShopAutomationEnabled({}), false);
    assert.equal(isRareShopAutomationEnabled({ rare_shop_auto_buy: false }), false);
    assert.equal(isRareShopAutomationEnabled({ rare_shop_auto_buy: true }), true);

    assert.deepEqual([...RARE_SHOP_AUTOMATION_KEYS].sort(), [
        'rare_shop_allow_diamond', 'rare_shop_allow_gold', 'rare_shop_auto_buy',
        'rare_shop_only_locked_mutant_illustrated', 'rare_shop_purchase_notify',
    ].sort());
    assert.equal(rareShopConfigChanged({}, {}), false);
    assert.equal(rareShopConfigChanged({}, { rare_shop_auto_buy: true }), true);
    assert.equal(rareShopConfigChanged({ rare_shop_allow_diamond: false }, { rare_shop_allow_diamond: true }), true);
    assert.ok(RARE_SHOP_CHECK_INTERVAL_MS > 0);
});

test('币种开关：金币默认允许，钻石必须显式开启，其它币种一律拒绝', () => {
    assert.equal(isCurrencyAllowed(GOLD_ITEM_ID, {}), true);
    assert.equal(isCurrencyAllowed(GOLD_ITEM_ID, { rare_shop_allow_gold: false }), false);
    assert.equal(isCurrencyAllowed(DIAMOND_ITEM_ID, {}), false);
    assert.equal(isCurrencyAllowed(DIAMOND_ITEM_ID, { rare_shop_allow_diamond: true }), true);
    assert.equal(isCurrencyAllowed(9999, { rare_shop_allow_gold: true, rare_shop_allow_diamond: true }), false);
    assert.equal(isCurrencyAllowed(0, {}), false);
});

test('decideRareShopTick：默认不花钻石，显式开启后两格都进入候选', () => {
    const dateKey = '2026-12-07';
    const disabled = decideRareShopTick(shop(), { rare_shop_auto_buy: false }, emptyState(), dateKey);
    assert.equal(disabled.skipped, 'disabled');
    assert.equal(disabled.buyCandidates.length, 0);

    const auto = { rare_shop_auto_buy: true, rare_shop_allow_gold: true, rare_shop_allow_diamond: false };
    const first = decideRareShopTick(shop(), auto, emptyState(), dateKey);
    assert.deepEqual(first.buyCandidates.map(item => item.index), [1], '默认只买金币格');

    const withDiamond = decideRareShopTick(shop(), { ...auto, rare_shop_allow_diamond: true }, emptyState(), dateKey);
    assert.deepEqual(withDiamond.buyCandidates.map(item => item.index), [1, 2]);

    // 不可购买 / 买不起 / 币种不允许都不进候选。
    const filtered = shop({
        goods: [
            { ...shop().goods[0], index: 1, available: false },
            { ...shop().goods[0], index: 2, affordable: false },
            shop().goods[0],
        ],
    });
    assert.deepEqual(decideRareShopTick(filtered, auto, emptyState(), dateKey).buyCandidates.map(item => item.index), [1]);
});

test('一天一次：买过的货架不再买，跨自然日状态自动清空', () => {
    const dateKey = '2026-12-07';
    const auto = { rare_shop_auto_buy: true, rare_shop_allow_gold: true, rare_shop_allow_diamond: true };
    const current = shop();
    const key1 = slotKey(current.goods[0]);
    const state = normalizeState({ date: dateKey, bought: [key1] }, dateKey);

    const second = decideRareShopTick(current, auto, state, dateKey);
    assert.deepEqual(second.buyCandidates.map(item => item.index), [2], 'slot1 已买过，只剩 slot2');

    const nextDay = normalizeState({ date: dateKey, bought: [key1] }, '2026-12-08');
    assert.deepEqual(nextDay.bought, [], '跨日清空购买记录');
    assert.deepEqual(decideRareShopTick(current, auto, nextDay, '2026-12-08').buyCandidates.map(item => item.index), [1, 2]);
});

test('slotKey：货架价格/物品变化即视为新候选', () => {
    const a = shop().goods[0];
    assert.equal(slotKey(a), '1:21353:40000');
    assert.notEqual(slotKey({ ...a, price: { ...a.price, count: 20000 } }), slotKey(a));
    assert.notEqual(slotKey({ ...a, reward: { ...a.reward, id: 99999 } }), slotKey(a));
    assert.notEqual(slotKey({ ...a, index: 2 }), slotKey(a));
});

test('checkRareShopTick：按剩余买整格，余额不足按余额压数量，成功后落盘并可推送', async () => {
    await withTempState(async (filePath) => {
        const dateKey = getSystemDateKey();
        fs.writeFileSync(filePath, JSON.stringify({ test: { date: dateKey, bought: [] } }));

        const rich = shop({
            goods: [
                { ...shop().goods[0], index: 1, remaining: 3, price: { id: GOLD_ITEM_ID, name: '金币', count: 40000, balance: 1_000_000 } },
                { ...shop().goods[0], index: 2, remaining: 7, price: { id: GOLD_ITEM_ID, name: '金币', count: 20000, balance: 60000 } },
            ],
        });
        const calls = [];
        const common = {
            automation: { rare_shop_auto_buy: true, rare_shop_allow_gold: true, rare_shop_allow_diamond: false, rare_shop_purchase_notify: true },
            accountId: 'test',
            filePath,
            getShop: async () => rich,
            buy: async (index, count) => {
                calls.push([index, count]);
                return { purchase: { reward: { name: '稀有种子', count } } };
            },
        };

        const first = await checkRareShopTick(common);
        assert.deepEqual(calls, [[1, 3], [2, 3]], '第 1 格买满 3 颗；第 2 格余额 60000/20000 只够 3 颗');
        assert.equal(first.bought.length, 2);
        assert.ok(first.push, '开启购买提醒时应产生推送');
        assert.match(first.push.content, /稀有种子/);

        const saved = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        assert.equal(saved.test.date, dateKey);
        assert.equal(saved.test.bought.length, 2, '买过的格子应落盘');

        // 同一天再跑一次：已买过的不重复买。
        const second = await checkRareShopTick(common);
        assert.equal(second.bought.length, 0, '一天一次，不重复购买');
        assert.deepEqual(calls, [[1, 3], [2, 3]]);
    });
});

test('checkRareShopTick：开关关闭直接跳过，不读取货架；读取失败优雅返回 error', async () => {
    let reads = 0;
    const disabled = await checkRareShopTick({
        automation: { rare_shop_auto_buy: false },
        accountId: 'test',
        getShop: async () => { reads++; return shop(); },
    });
    assert.equal(disabled.skipped, 'disabled');
    assert.equal(reads, 0, '开关关闭时不应触发任何协议读取');
    assert.equal(disabled.bought.length, 0);
    assert.equal(disabled.push, null);

    await withTempState(async (filePath) => {
        const failed = await checkRareShopTick({
            automation: { rare_shop_auto_buy: true, rare_shop_allow_gold: true },
            accountId: 'test',
            filePath,
            getShop: async () => { throw new Error('网络异常'); },
        });
        assert.equal(failed.skipped, 'error');
        assert.equal(failed.bought.length, 0);
    });
});
