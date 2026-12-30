const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const store = require('../dist/models/store');

// 餐厅自动化开关持久化的回归锁。
// 现场：面板把 9 个开关一起保存，但偷学四开关不在 DEFAULT_ACCOUNT_CONFIG.automation 里，
// applyConfigSnapshot 的 `next.automation[k] === undefined` 守卫会把它们静默丢掉
// （ALLOWED_AUTOMATION_KEYS 也就没有它们）→ 表现为「打开 → 保存 → 重新打开变回关闭」。

const ACCOUNT_ID = '__test_restaurant_automation__';

/** 自动化的权威键清单：从 auto.ts 的 RESTAURANT_AUTOMATION_KEYS 读，避免两处各维护一份。 */
function restaurantKeysFromSource() {
    const src = fs.readFileSync(path.join(__dirname, '../src/services/restaurant/auto.ts'), 'utf8');
    const start = src.indexOf('const RESTAURANT_AUTOMATION_KEYS = [');
    const end = src.indexOf('] as const;', start);
    assert.ok(start > 0 && end > start, '未定位到 RESTAURANT_AUTOMATION_KEYS');
    return [...src.slice(start, end).matchAll(/'([a-z0-9_]+)'/g)].map(match => match[1]);
}

test('餐厅自动化：auto.ts 里的每个开关都必须在默认配置里有定义', () => {
    const automation = store.getAutomation(ACCOUNT_ID);
    const keys = restaurantKeysFromSource();
    assert.ok(keys.length >= 9, `解析到的开关数偏少：${keys.length}`);
    for (const key of keys) {
        assert.ok(Object.hasOwn(automation, key), `默认配置缺少 ${key}（保存后会被 applyConfigSnapshot 静默丢弃）`);
        // 自动招待顾客默认开启：否则服务端不落座，「在座与到点」恒为 0；其余开关默认关
        const expected = key === 'restaurant_auto_seat_customers' ? true : false;
        assert.equal(automation[key], expected, `${key} 默认值不符`);
    }
});

test('餐厅自动化：偷学四开关保存后不会被丢弃', () => {
    // persist:false：只测归一化/合并行为，不写 core/data/account-configs。
    const snapshot = store.applyConfigSnapshot({
        automation: {
            restaurant_auto_study_recall: true,
            restaurant_auto_study_tuition: true,
            restaurant_auto_study_expose: true,
            restaurant_auto_study_dispatch: true,
        },
    }, { accountId: ACCOUNT_ID, persist: false });

    assert.equal(snapshot.automation.restaurant_auto_study_recall, true);
    assert.equal(snapshot.automation.restaurant_auto_study_tuition, true);
    assert.equal(snapshot.automation.restaurant_auto_study_expose, true);
    assert.equal(snapshot.automation.restaurant_auto_study_dispatch, true);
});

test('餐厅自动化：关掉偷学开关也能落盘（不是只写 true）', () => {
    store.applyConfigSnapshot({
        automation: { restaurant_auto_study_dispatch: true },
    }, { accountId: ACCOUNT_ID, persist: false });

    const snapshot = store.applyConfigSnapshot({
        automation: { restaurant_auto_study_dispatch: false },
    }, { accountId: ACCOUNT_ID, persist: false });

    assert.equal(snapshot.automation.restaurant_auto_study_dispatch, false);
});

test('餐厅自动化：巡查间隔与开关互不影响', () => {
    const snapshot = store.applyConfigSnapshot({
        automation: { restaurant_check_minutes: 5, restaurant_check_max_minutes: 30 },
    }, { accountId: ACCOUNT_ID, persist: false });

    assert.equal(snapshot.automation.restaurant_check_minutes, 5);
    assert.equal(snapshot.automation.restaurant_check_max_minutes, 30);
    assert.equal(snapshot.automation.restaurant_auto_study_dispatch, false);
});
