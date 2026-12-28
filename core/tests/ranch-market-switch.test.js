const assert = require('node:assert/strict');
const test = require('node:test');

const {
    RANCH_AUTOMATION_DEFAULTS, RANCH_MARKET_SWITCH_KEYS, RANCH_MARKET_SWITCH_BY_CURRENCY,
    isRanchMarketEnabled, migrateRanchMarketAutomation, normalizeRanchSetting,
} = require('../dist/config/ranch-automation');

test('集市松果换金券是独立开关，默认关闭', () => {
    assert.equal(RANCH_AUTOMATION_DEFAULTS.ranch_market_pinecone_gold, false, '烧松果的兑换默认不开启');
    assert.ok(RANCH_MARKET_SWITCH_KEYS.includes('ranch_market_pinecone_gold'));
    assert.deepEqual(RANCH_MARKET_SWITCH_BY_CURRENCY[1008],
        ['ranch_market_organic_pinecone', 'ranch_market_pinecone_gold'], '同一种松果对应两个货架开关');
});

test('只开松果换金券也会让集市阶段运行', () => {
    assert.equal(isRanchMarketEnabled({ ranch_market_pinecone_gold: true }), true);
    assert.equal(isRanchMarketEnabled({ ranch_market_organic_poop: false, ranch_market_organic_pinecone: false, ranch_market_pinecone_gold: false }), false);
});

test('旧总开关只迁移化肥开关，不会把松果换金券带成开启', () => {
    const migrated = migrateRanchMarketAutomation({ ranch_market_organic: true });
    assert.equal(migrated.ranch_market_organic_poop, true);
    assert.equal(migrated.ranch_market_organic_pinecone, true);
    assert.equal(migrated.ranch_market_pinecone_gold, undefined, '新增的消耗型兑换必须由用户显式开启');
});

test('配置归一化接受松果换金券开关且只认布尔值', () => {
    assert.equal(normalizeRanchSetting('ranch_market_pinecone_gold', true), true);
    assert.equal(normalizeRanchSetting('ranch_market_pinecone_gold', false), false);
    assert.throws(() => normalizeRanchSetting('ranch_market_pinecone_gold', 'yes'), /布尔/);
});
