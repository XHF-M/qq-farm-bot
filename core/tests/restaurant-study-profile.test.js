const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/**
 * F-38 偷师好友建档 + 菜系等级筛选 回归锁（依据上游 6eade882 / c6699a2a）。
 *
 * 只测纯函数与档案存取：真正的派遣循环还在 core/src/services/restaurant/index.ts
 * （玩法后端文件），挂载时只调用这里的 planStudyHosts / studyHostMarkLearnable / saveStudyHostMarks。
 *
 * 菜谱目录（core/src/activity-data/restaurant-2026122801.json）：
 * 8 个菜系各 50 道主餐，解锁等级写在 cond「餐厅等级:N」里；配餐 cuisineId=0，等级 2/4/6…
 * 本文件用到的锚点：1901001 川菜 L1、1901002 川菜 L3、1901003 川菜 L5、
 * 1902001 鲁菜 L1、1902002 鲁菜 L3、1902003 鲁菜 L5、1908001 徽菜 L1（外菜系未收录新菜）、
 * 1900001 配餐 L2、1900402 配餐 L4。
 */

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'restaurant-study-'));
process.env.FARM_DATA_DIR = tmp;

const {
    buildCuisineStudyProgress,
    planStudyHosts,
    studyableFromRecipes,
    loadStudyHostMarks,
    saveStudyHostMarks,
    studyHostMarkLearnable,
    studyHostMarkLocked,
    withStudyHostBusy,
    STUDY_EXHAUSTED_RECHECK_MS,
    STUDY_LOCKED_RECHECK_MS,
} = require('../dist/services/restaurant/auto-social');

const SELF = '100000000000000001';

test('菜系进度：这一级已学完的菜系标记 doneAtMyLevel，没学完的记最低未学等级', () => {
    // 只差鲁菜 1902003（L5）没学；配餐全学完
    const isStudyable = (recipeId) => Number(recipeId) === 1902003;
    const progress = buildCuisineStudyProgress(5, isStudyable);
    assert.ok(progress);
    assert.equal(progress.sideDoneAtMyLevel, true, '配餐没有未学的，说明配餐已吃完');
    const chuan = progress.byCuisine.get(1);
    assert.equal(chuan.doneAtMyLevel, true, '川菜 L1-L5 全掌握');
    assert.equal(chuan.nextHigherLevel, 7, '川菜下一档是 L7');
    const lu = progress.byCuisine.get(2);
    assert.equal(lu.doneAtMyLevel, false);
    assert.equal(lu.minUnmasteredLevel, 5, '鲁菜还差 L5 那道');
    // 自身等级未知时无法剪枝
    assert.equal(buildCuisineStudyProgress(0, isStudyable), null);
});

test('未掌握判定：自己的 recipeAll 里没有的菜谱（外菜系新菜）必须算可学', () => {
    const recipes = [
        { recipeId: 1901001, notMastered: true, mastered: false, levelLocked: false },
        { recipeId: 1901002, notMastered: false, mastered: true, levelLocked: false },
        { recipeId: 1901003, notMastered: true, mastered: false, levelLocked: true },
    ];
    const isStudyable = studyableFromRecipes(recipes, [1902003]);
    assert.equal(isStudyable(1901001), true, '没学完的自家菜可以学');
    assert.equal(isStudyable(1901002), false, '已掌握的不学');
    assert.equal(isStudyable(1901003), false, '等级未解锁的不学');
    assert.equal(isStudyable(1908001), true, '外菜系未收录的菜谱不在 recipeAll 里，也必须可学（上游 c6699a2a 的坑）');
    assert.equal(isStudyable(1902003), false, '正在学的那道不重复派');
});

test('排队：已知可学的好友先跑，没扫过的次之，接待位满的垫后，上一轮那位只兜底', () => {
    const now = Date.now();
    const marks = {
        '1001': {
            status: 'learnable', checkedAt: now, myLevel: 5,
            learnableDishes: [{ recipeId: 1908001, level: 1, isMain: true }],
        },
        '1003': {
            status: 'learnable', checkedAt: now, myLevel: 5, busyUntil: now + 60_000,
            learnableDishes: [{ recipeId: 1902002, level: 3, isMain: true }],
        },
        '1005': { status: 'busy', checkedAt: now, myLevel: 5, busyUntil: now + 60_000 },
    };
    const plan = planStudyHosts({
        hosts: ['1001', '1002', '1003', '1004', '1005', '1006'],
        marks,
        myLevel: 5,
        selfFarmLevel: 40,
        friendLevels: { '1002': 60, '1004': 30 },
        lastHost: '1006',
        isStudyable: (id) => Number(id) === 1908001 || Number(id) === 1902002,
        now,
    });
    const order = plan.primary.map((entry) => `${entry.gid}:${entry.tier}`);
    assert.deepEqual(order, ['1001:learnable', '1002:unscanned', '1004:unscanned', '1003:busy_learnable', '1005:busy_unknown']);
    // 没扫过的好友里，农场等级更高的（餐厅大概率也更高）排前面
    assert.equal(plan.totalWhitelist, 6);
    assert.equal(plan.knownLearnableCount, 2);
    assert.deepEqual(plan.fallback.map((entry) => `${entry.gid}:${entry.tier}`), ['1006:last_host']);
});

test('剪枝：菜系在这一级学完了、或好友等级低于未学门槛的都不排，并给出计数', () => {
    const now = Date.now();
    // 只差鲁菜 1902003（L5）：川菜整片可以跳过，鲁菜需要等级 ≥5 的餐厅
    const isStudyable = (id) => Number(id) === 1902003;
    const marks = {
        '2001': { status: 'exhausted', checkedAt: now, myLevel: 5, cuisineId: 1, hostRestaurantLevel: 5, hasLearnableSide: false },
        '2002': { status: 'exhausted', checkedAt: now, myLevel: 5, cuisineId: 2, hostRestaurantLevel: 3, hasLearnableSide: false },
        '2003': {
            status: 'exhausted', checkedAt: now - STUDY_EXHAUSTED_RECHECK_MS - 1000, myLevel: 5,
            cuisineId: 2, hostRestaurantLevel: 9, hasLearnableSide: false,
        },
        '2004': { status: 'exhausted', checkedAt: now, myLevel: 5, cuisineId: 2, hostRestaurantLevel: 9, hasLearnableSide: false },
    };
    const plan = planStudyHosts({ hosts: ['2001', '2002', '2003', '2004'], marks, myLevel: 5, isStudyable, now });
    assert.equal(plan.skippedCuisineDone, 1, '川菜已学完 → 不再打扰');
    assert.equal(plan.skippedHostLevelLow, 1, '鲁菜要 L5，对方只到 L3 → 跳过');
    // 2004 也记着 exhausted 但档案还新、我又没升级 → 这轮跳过
    assert.equal(plan.skippedExhausted, 1);
    assert.deepEqual(plan.primary, [], '没有新证据时不重复扫');
    assert.deepEqual(plan.fallback.map((entry) => `${entry.gid}:${entry.tier}`), ['2003:stale_recheck']);
});

test('已学完好友在我升级/对方升级前不再复查，过期才进兜底复查', () => {
    const now = Date.now();
    const exhausted = { status: 'exhausted', checkedAt: now, myLevel: 5, nextUnlockLevel: 7 };
    // 我自己没升级：跳过
    const same = planStudyHosts({
        hosts: ['3001'], marks: { '3001': { ...exhausted } }, myLevel: 5, selfFarmLevel: 40, friendLevels: { '3001': 50 },
        isStudyable: () => false, now,
    });
    assert.equal(same.skippedExhausted, 1);
    assert.equal(same.primary.length, 0);
    // 我升到 7 级：解锁了下一档菜，重新扫
    const upgraded = planStudyHosts({
        hosts: ['3001'], marks: { '3001': { ...exhausted } }, myLevel: 7, selfFarmLevel: 40, friendLevels: { '3001': 50 },
        isStudyable: () => false, now,
    });
    assert.deepEqual(upgraded.primary.map((entry) => `${entry.gid}:${entry.tier}`), ['3001:unscanned']);
    // 档案过期（6 小时以上）且等级没变：进兜底复查
    const stale = planStudyHosts({
        hosts: ['3001'], marks: { '3001': { ...exhausted, checkedAt: now - STUDY_EXHAUSTED_RECHECK_MS - 1000 } },
        myLevel: 5, selfFarmLevel: 40, friendLevels: { '3001': 50 }, isStudyable: () => false, now,
    });
    assert.deepEqual(stale.fallback.map((entry) => `${entry.gid}:${entry.tier}`), ['3001:stale_recheck']);
});

test('未开放偷师的好友记 locked，24 小时内不再扫；对方农场升级会提前复查', () => {
    const now = Date.now();
    const locked = { '4001': { status: 'locked', checkedAt: now, myLevel: 5, lastCode: 1054101, hostFarmLevel: 40 } };
    const skipped = planStudyHosts({
        hosts: ['4001'], marks: locked, myLevel: 5, selfFarmLevel: 40, friendLevels: { '4001': 40 },
        isStudyable: () => true, now,
    });
    assert.equal(skipped.skippedLocked, 1);
    const grew = planStudyHosts({
        hosts: ['4001'], marks: locked, myLevel: 5, selfFarmLevel: 40, friendLevels: { '4001': 45 },
        isStudyable: () => true, now,
    });
    assert.deepEqual(grew.fallback.map((entry) => `${entry.gid}:${entry.tier}`), ['4001:stale_recheck']);
    const expired = planStudyHosts({
        hosts: ['4001'],
        marks: { '4001': { ...locked['4001'], checkedAt: now - STUDY_LOCKED_RECHECK_MS - 1000 } },
        myLevel: 5, selfFarmLevel: 40, friendLevels: { '4001': 40 }, isStudyable: () => true, now,
    });
    assert.equal(expired.fallback.length, 1);
});

test('建档：读到可学菜记下具体菜谱（含外菜系新菜）与对方菜系', () => {
    const mark = studyHostMarkLearnable([
        { dishId: '1908001', dishUnlockLevel: 1, isMainDish: true },
        { dishId: '1902003', dishUnlockLevel: 5, isMainDish: true },
    ], { myLevel: 5, hostRestaurantLevel: 5, friendLevel: 42 });
    assert.equal(mark.status, 'learnable');
    assert.equal(mark.cuisineId, 8, '取主菜对应的菜系（徽菜），外菜系也要能学');
    assert.equal(mark.hostRestaurantLevel, 5);
    assert.equal(mark.hostFarmLevel, 42);
    assert.deepEqual(mark.learnableDishes.map((dish) => dish.recipeId), [1908001, 1902003]);
    assert.equal(mark.hasLearnableSide, false);
    assert.equal(mark.maxDishLevel, 5);
});

test('建档：只有超出自身等级的菜时记 exhausted 并留下 nextUnlockLevel，供升级后复查', () => {
    const mark = studyHostMarkLearnable([
        { dishId: '1901003', dishUnlockLevel: 5, isMainDish: true },
    ], { myLevel: 3, friendLevel: 40 });
    assert.equal(mark.status, 'exhausted');
    assert.equal(mark.nextUnlockLevel, 5);
    assert.equal(mark.maxDishLevel, 5);
    assert.equal(mark.myLevel, 3);
    assert.equal(mark.learnableDishes, undefined);
});

test('建档：locked 记错误码，busy 只压时间不改结论', () => {
    const locked = studyHostMarkLocked({ myLevel: 5, code: 1054101, friendLevel: 44 });
    assert.equal(locked.status, 'locked');
    assert.equal(locked.lastCode, 1054101);
    assert.equal(locked.hostFarmLevel, 44);
    const learnable = studyHostMarkLearnable([{ dishId: '1901001', dishUnlockLevel: 1, isMainDish: true }], { myLevel: 5 });
    const busy = withStudyHostBusy(learnable, 1_700_000_000_000);
    assert.equal(busy.status, 'learnable', '接待位满只是暂时的，可学结论要留着');
    assert.equal(busy.busyUntil, 1_700_000_000_000);
    assert.deepEqual(busy.learnableDishes, learnable.learnableDishes);
});

test('档案存取：按账号落盘、能读回，非法 gid 与坏文件都当空档案', () => {
    const marks = {
        '1220537209': studyHostMarkLearnable([{ dishId: '1901001', dishUnlockLevel: 1, isMainDish: true }], { myLevel: 5 }),
    };
    saveStudyHostMarks(SELF, marks);
    const file = path.join(tmp, `restaurant-study-${SELF}.json`);
    assert.ok(fs.existsSync(file), '档案写到 FARM_DATA_DIR');
    const loaded = loadStudyHostMarks(SELF);
    assert.equal(loaded['1220537209'].status, 'learnable');
    assert.deepEqual(loaded['1220537209'].learnableDishes, marks['1220537209'].learnableDishes);
    assert.deepEqual(loadStudyHostMarks('not-a-gid'), {});
    assert.deepEqual(loadStudyHostMarks('999999999999999999'), {}, '没档案就是空');
    fs.writeFileSync(file, '{broken', 'utf8');
    assert.deepEqual(loadStudyHostMarks(SELF), {}, '坏档案不能让巡查挂掉');
});
