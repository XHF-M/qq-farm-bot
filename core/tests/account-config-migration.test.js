const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

/**
 * F-31 一次性迁移的行为锁：老账号 `restaurant_auto_seat_customers: true` 只在
 * 「其余 restaurant_auto_* 开关一个都没开」时刷成 false，且带版本标记幂等。
 * 每个场景开独立子进程 + 独立 FARM_DATA_DIR，避免碰到 core/data 真机数据。
 */

const DIST = path.resolve(__dirname, '../dist');
const MIGRATION_ID = 'restaurant-seat-customers-default-off';

/** 造一份最小可加载的数据目录：store.json + account-configs/{.format.json,<id>.json}。 */
function seed(configs) {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'f31-'));
    const accountDir = path.join(dataDir, 'account-configs');
    fs.mkdirSync(accountDir, { recursive: true });
    fs.writeFileSync(path.join(accountDir, '.format.json'), JSON.stringify({ version: 1 }, null, 2));
    for (const [id, automation] of Object.entries(configs)) {
        fs.writeFileSync(path.join(accountDir, `${id}.json`), JSON.stringify({ automation }, null, 2));
    }
    fs.writeFileSync(path.join(dataDir, 'store.json'), JSON.stringify({}, null, 2));
    return { dataDir, accountDir };
}

function readAccount(accountDir, id) {
    return JSON.parse(fs.readFileSync(path.join(accountDir, `${id}.json`), 'utf8'));
}

function readGlobal(dataDir) {
    return JSON.parse(fs.readFileSync(path.join(dataDir, 'store.json'), 'utf8'));
}

/** 在子进程里触发既有加载路径（global-config 顶层会调 loadGlobalConfig）。 */
function runLoad(dataDir, env = {}) {
    const script = `require(${JSON.stringify(path.join(DIST, 'models/store/global-config.js'))});`;
    return execFileSync(process.execPath, ['-e', script], {
        env: { ...process.env, FARM_DATA_DIR: dataDir, FARM_ACCOUNT_ID: '', ...env },
        encoding: 'utf8',
    });
}

test('planRestaurantSeatCustomersMigration：只挑其余餐厅开关全关的账号', () => {
    const { planRestaurantSeatCustomersMigration } = require('../dist/models/store/shared-state.js');
    const plan = planRestaurantSeatCustomersMigration({
        1: { automation: { restaurant_auto_seat_customers: true } },
        // 手动开过别的餐厅开关 → 不动
        2: { automation: { restaurant_auto_seat_customers: true, restaurant_auto_restock: true } },
        // 非餐厅开关打开不影响判定
        3: { automation: { restaurant_auto_seat_customers: true, farm_auto_fertilize: true } },
        // 其它餐厅开关是显式 false 也算「没开过」
        4: { automation: { restaurant_auto_seat_customers: true, restaurant_auto_clean_trash: false } },
        // 本来就不是 true → 不动
        5: { automation: { restaurant_auto_seat_customers: false } },
        6: { automation: {} },
        7: {},
    });
    assert.deepEqual(plan.map(entry => entry.accountId).sort(), ['1', '3', '4']);
    assert.equal(plan[0].before, true);
});

test('加载路径上的迁移：只改合格账号，其余原样，并写版本标记', () => {
    const { dataDir, accountDir } = seed({
        1: { restaurant_auto_seat_customers: true },
        2: { restaurant_auto_seat_customers: true, restaurant_auto_restock: true },
    });
    const output = runLoad(dataDir);
    assert.match(output, new RegExp(MIGRATION_ID));

    assert.equal(readAccount(accountDir, '1').automation.restaurant_auto_seat_customers, false, '合格账号应被关掉');
    assert.equal(readAccount(accountDir, '2').automation.restaurant_auto_seat_customers, true, '手动开过的账号不能动');
    assert.equal(readAccount(accountDir, '2').automation.restaurant_auto_restock, true);
    assert.equal(readGlobal(dataDir).accountConfigMigrations[MIGRATION_ID], 1, '应写版本标记');
});

test('幂等：重跑不再改文件、标记保持 1', () => {
    const { dataDir, accountDir } = seed({ 1: { restaurant_auto_seat_customers: true } });
    runLoad(dataDir);
    const afterFirst = readAccount(accountDir, '1');

    // 有人手动把它开回来后再重启：已迁移过的机器不该再刷一遍。
    fs.writeFileSync(
        path.join(accountDir, '1.json'),
        JSON.stringify({ automation: { ...afterFirst.automation, restaurant_auto_seat_customers: true } }, null, 2),
    );
    runLoad(dataDir);

    assert.equal(readAccount(accountDir, '1').automation.restaurant_auto_seat_customers, true, '带标记后不应重复迁移');
    assert.equal(readGlobal(dataDir).accountConfigMigrations[MIGRATION_ID], 1);
});

test('干跑：FARM_ACCOUNT_CONFIG_MIGRATION_DRY_RUN=1 时不改文件也不写标记', () => {
    const { dataDir, accountDir } = seed({ 1: { restaurant_auto_seat_customers: true } });
    const before = fs.readFileSync(path.join(accountDir, '1.json'), 'utf8');
    const output = runLoad(dataDir, { FARM_ACCOUNT_CONFIG_MIGRATION_DRY_RUN: '1' });

    assert.match(output, /干跑/);
    assert.equal(fs.readFileSync(path.join(accountDir, '1.json'), 'utf8'), before, '干跑不能改账号文件');
    assert.equal(readGlobal(dataDir).accountConfigMigrations, undefined, '干跑不能写标记');
});

test('describeAccountConfigMigrations：只读，不产生任何写入', () => {
    const { dataDir, accountDir } = seed({ 1: { restaurant_auto_seat_customers: true } });
    const script = `const s = require(${JSON.stringify(path.join(DIST, 'models/store/shared-state.js'))});
console.log(JSON.stringify(s.describeAccountConfigMigrations()));`;
    const result = JSON.parse(execFileSync(process.execPath, ['-e', script], {
        env: { ...process.env, FARM_DATA_DIR: dataDir, FARM_ACCOUNT_ID: '' },
        encoding: 'utf8',
    }).trim());

    assert.equal(result.marker, 0);
    assert.deepEqual(result.plan.map(entry => entry.accountId), ['1']);
    assert.equal(readAccount(accountDir, '1').automation.restaurant_auto_seat_customers, true);
    assert.equal(fs.existsSync(path.join(dataDir, 'store.json')) && Object.keys(readGlobal(dataDir)).length, 0);
});
