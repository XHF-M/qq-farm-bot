const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
    SOLAR_TERMS_AUTO_INTERVAL_MS,
    SOLAR_TERMS_AUTO_FIRST_RUN_DELAY_MS,
    isSolarTermsAutoEnabled,
    solarTermsAutoConfigChanged,
    pickSolarQuizTargets,
} = require('../dist/services/solar-terms-auto');

const read = relative => fs.readFileSync(path.resolve(__dirname, '../..', relative), 'utf8');

function event(overrides = {}) {
    return {
        id: 405, name: '大雪', canAnswer: true, canClaim: true,
        question: '大雪是二十四节气中的第几个？',
        options: ['A.第一个', 'B.第二个', 'C.第三个', 'D.最后一个'],
        answerIndex: 3, wrongOptions: [],
        ...overrides,
    };
}

test('默认关闭：开关判断、配置变更与轮询间隔', () => {
    assert.equal(isSolarTermsAutoEnabled(), false);
    assert.equal(isSolarTermsAutoEnabled({}), false);
    assert.equal(isSolarTermsAutoEnabled({ solar_terms_auto_answer: false }), false);
    assert.equal(isSolarTermsAutoEnabled({ solar_terms_auto_answer: true }), true);
    assert.equal(solarTermsAutoConfigChanged({ solar_terms_auto_answer: false }, { solar_terms_auto_answer: true }), true);
    assert.equal(solarTermsAutoConfigChanged({ solar_terms_auto_answer: true }, { solar_terms_auto_answer: true }), false);
    assert.equal(SOLAR_TERMS_AUTO_INTERVAL_MS, 30 * 60 * 1000);
    assert.ok(SOLAR_TERMS_AUTO_FIRST_RUN_DELAY_MS > 0);
});

test('只答服务端确认可答、题库答案可靠的节令', () => {
    const result = pickSolarQuizTargets([event()]);
    assert.deepEqual(result.targets, [{
        id: 405, name: '大雪', question: '大雪是二十四节气中的第几个？', optionIndex: 3,
    }]);
    assert.deepEqual(result.skipped, []);

    // 服务端说不能答（窗口没开 / 今天答过 / 今天答错）就不答。
    for (const canAnswer of [false, undefined, null]) {
        assert.equal(pickSolarQuizTargets([event({ canAnswer })]).targets.length, 0);
    }
    assert.equal(pickSolarQuizTargets(null).targets.length, 0);
});

test('题库缺题、缺选项、缺答案、下标越界一律跳过，不猜答案', () => {
    for (const patch of [
        { question: ' ' },
        { options: [] },
        { options: undefined },
        // 关键回归：Number(null) === 0，绝不能把「题库没答案」当成选 A。
        { answerIndex: null },
        { answerIndex: undefined },
        { answerIndex: -1 },
        { answerIndex: 4 },
        { answerIndex: 0.5 },
        { answerIndex: '3' },
    ]) {
        const result = pickSolarQuizTargets([event(patch)]);
        assert.equal(result.targets.length, 0, `应跳过 ${JSON.stringify(patch)}`);
        assert.match(result.skipped[0].reason, /题库/);
    }
});

test('题库答案被服务端标成错项时跳过，避免浪费当天唯一机会', () => {
    const result = pickSolarQuizTargets([event({ wrongOptions: [3] })]);
    assert.equal(result.targets.length, 0);
    assert.match(result.skipped[0].reason, /标错/);
    // 标的是别的选项，不影响本题。
    assert.equal(pickSolarQuizTargets([event({ wrongOptions: [0, 1] })]).targets.length, 1);
});

test('多个节令逐条独立判断，一条跳过不影响另一条', () => {
    const result = pickSolarQuizTargets([
        event({ id: 401, name: '重阳', answerIndex: null }),
        event({ id: 402, name: '霜降', answerIndex: 2 }),
        event({ id: 403, name: '立冬', canAnswer: false }),
    ]);
    assert.deepEqual(result.targets.map(v => v.id), [402]);
    assert.deepEqual(result.skipped.map(v => v.id), [401]);
});

test('源码级契约：开关进白名单、答题复用同一服务端动作、worker 三处接线', () => {
    const types = read('core/src/types/config.ts');
    assert.match(types, /solar_terms_auto_answer: boolean/);

    const defaults = read('core/src/models/store/shared-state.ts');
    assert.match(defaults, /solar_terms_auto_answer: false/);
    // ALLOWED_AUTOMATION_KEYS 由 DEFAULT_ACCOUNT_CONFIG.automation 的键派生，写进默认值即进白名单。
    assert.match(defaults, /ALLOWED_AUTOMATION_KEYS: Set<string> = new Set\(Object\.keys\(DEFAULT_ACCOUNT_CONFIG\.automation\)\)/);

    const service = read('core/src/services/solar-terms-auto.ts');
    assert.match(service, /operateSolarCalendar\('answer'/);
    assert.match(service, /operateSolarCalendar\('claim'/);
    assert.match(service, /expectedQuestion: target\.question/);
    assert.match(service, /event\?\.canClaim === true/);
    assert.match(service, /typeof answerIndex !== 'number'/);

    const worker = read('core/src/core/worker.ts');
    assert.match(worker, /function startSolarTermsTimer\(\)/);
    assert.match(worker, /function stopSolarTermsTimer\(\)/);
    assert.match(worker, /function runSolarTermsTick\(\)/);
    assert.match(worker, /'solar_terms_interval'/);
    assert.match(worker, /'solar_terms_first_run'/);
    assert.match(worker, /'solar_terms_after_save'/, '刚打开开关要给一次立即执行的机会');
    assert.match(worker, /solarTermsSkipNotified/, '跳过提示不能每半小时刷一条');
    assert.match(worker, /startSolarTermsTimer\(\);/);
});

test('白名单默认值与题库答案在编译产物里可用', () => {
    const shared = require('../dist/models/store/shared-state');
    assert.equal(shared.DEFAULT_ACCOUNT_CONFIG.automation.solar_terms_auto_answer, false);
    assert.equal(shared.ALLOWED_AUTOMATION_KEYS.has('solar_terms_auto_answer'), true);

    const bank = require('../dist/activity-data/solar-calendar.json');
    for (const entry of bank.events.filter(v => v.answer_index !== undefined)) {
        const options = String(entry.answer || '').split(';');
        assert.ok(Number.isInteger(entry.answer_index));
        assert.ok(entry.answer_index >= 0 && entry.answer_index < options.length,
            `${entry.name} 的答案下标应落在选项范围内`);
        assert.equal(pickSolarQuizTargets([event({
            id: entry.id,
            canAnswer: true,
            question: entry.question,
            options,
            answerIndex: entry.answer_index,
            wrongOptions: [],
        })]).targets[0].optionIndex, entry.answer_index);
    }
});
