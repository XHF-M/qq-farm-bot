import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8')

const PANEL = 'web/src/components/restaurant/RestaurantPanel.vue'
const STUDY = 'web/src/components/restaurant/partitions/StudyPartition.vue'
const STAFF = 'web/src/components/restaurant/partitions/StaffPartition.vue'
const CONTEXT = 'web/src/components/restaurant/panel-context.ts'
const PREVIEW = 'web/src/preview-restaurant-v2.ts'

test('进行中的偷师用 pendingProficiency 显示已积累熟练度，不用 gainedProficiency', () => {
    const panel = read(PANEL)
    const study = read(STUDY)

    // 文案函数必须读 pending，且渲染处只能走这个函数
    assert.match(
        panel,
        /function dispatchMasteryText\(record: StudyDispatch\)[\s\S]*?pendingProficiency[\s\S]*?\n\}/,
        '熟练度文案应基于 pendingProficiency 计算',
    )
    assert.match(study, /已积累熟练度|dispatchMasteryText\(record\)/, '「我在学」行应渲染累计熟练度文案')
    assert.doesNotMatch(study, /已得 \+\{\{ record\.gainedProficiency/, 'gainedProficiency 在召回结算前恒为 0，不能作为进行中进度')
    assert.doesNotMatch(study, /预计 \+/, '旧的「预计 +N」写法应被累计熟练度文案取代')
})

test('state=2（已完成待召回）仍留在「我在学」，进度 100%，文案「已完成，待召回」', () => {
    const panel = read(PANEL)
    const study = read(STUDY)

    // 分段判定：活跃 = LEARNING/DONE，只有 SETTLED 或带 endReason 才进历史
    const finishedFn = panel.slice(panel.indexOf('function isStudyFinished'))
    assert.match(finishedFn.slice(0, 1200), /if \(Number\(record\.endReason \|\| 0\) > 0\) return true/, '带 endReason 的记录应判为历史')
    assert.match(finishedFn.slice(0, 1200), /if \(state === 3\) return true/, 'SETTLED 应判为历史')
    assert.doesNotMatch(finishedFn.slice(0, 1200), /if \(state === 2\) return true/, 'DONE 不能直接判为历史，否则待召回记录会消失')

    assert.match(panel, /function dispatchProgressPercent\(record: StudyDispatch\) \{\s*if \(Number\(record\?\.state \|\| 0\) === 2\) return 100/, '待召回记录进度应固定 100%')
    assert.match(panel, /function dispatchStatusText\(record: StudyDispatch\) \{\s*if \(Number\(record\?\.state \|\| 0\) === 2\) return '已完成，待召回'/, '待召回记录应显示「已完成，待召回」')

    // 模板走的是这两个函数，不能退回原始时长计算
    assert.match(study, /dispatchProgressPercent\(record\)/, '「我在学」进度条应使用 dispatchProgressPercent')
    assert.match(study, /dispatchStatusText\(record\)/, '「我在学」状态副文案应使用 dispatchStatusText')
})

test('候选雇员 key 用 cfg:/uid: 复合前缀，好友雇佣（无 cfgId）不会撞 key', () => {
    const panel = read(PANEL)
    const keyFn = panel.slice(panel.indexOf('function candidateRowKey'), panel.indexOf('function candidateRowKey') + 700)
    assert.match(keyFn, /`cfg:\$\{cfgId\}/, '有 cfgId 时用 cfg: 前缀')
    assert.match(keyFn, /`uid:\$\{uid \|\| candidate\.name \|\| candidate\.staffId\}`/, '无 cfgId（好友雇佣）时回落到 uid: 前缀')
    assert.doesNotMatch(keyFn, /'no-cfg'/, '旧的 no-cfg 兜底会把所有无 cfgId 的候选塌成同一个 key')
})

test('在岗上限为 0 时显示「不限」，不再显示 0/0', () => {
    const panel = read(PANEL)
    const staff = read(STAFF)
    assert.match(panel, /function staffLimitText\([\s\S]*?return value > 0 \? String\(value\) : '不限'/, '上限 0 应显示「不限」')
    assert.match(panel, /function staffVacancyText\([\s\S]*?if \(value <= 0\) return '不限'/, '上限未知时空缺应为「不限」')
    assert.match(staff, /staffLimitText\(staff\.limit\)/, '在岗文案应走 staffLimitText')
    assert.match(staff, /staffVacancyText\(staff\.limit, staff\.staffs\.length\)/, '岗位空缺应走 staffVacancyText')
    assert.doesNotMatch(staff, /\{\{ staff\.limit \}\}/, '不能直接渲染原始 limit')
})

test('新状态文案与 key 函数都挂进 context，分区组件才能取到', () => {
    const context = read(CONTEXT)
    const panel = read(PANEL)
    for (const name of ['dispatchStatusText', 'dispatchProgressPercent', 'dispatchMasteryText', 'staffLimitText', 'staffVacancyText']) {
        assert.match(context, new RegExp(`${name}:`), `panel-context 缺少 ${name} 的类型声明`)
        assert.match(panel, new RegExp(`\\n  ${name},`), `RestaurantPanel 的 provide 缺少 ${name}`)
    }
})

test('预览夹具覆盖待召回与空 gained 两种状态，便于本地自检', () => {
    const preview = read(PREVIEW)
    assert.match(preview, /state: 2/, '预览应有一条 state=2 的待召回记录')
    assert.match(preview, /gainedProficiency: '0'/, '预览里进行中的记录应保持 gained=0，验面板不依赖它')
})
