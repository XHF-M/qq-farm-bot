import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8')

test('牧场商店「购买后自动放养」开关：切 tab / 刷新后保留', () => {
    const panel = read('web/src/components/ranch/RanchMallPanel.vue')
    const view = read('web/src/views/Ranch.vue')

    // 商城三个 tab 用不同 key 重建组件，组件内 ref 会复位；必须走持久化存储。
    assert.ok(/RanchMallPanel[\s\S]*?:key=/.test(view), '牧场页按 tab key 重建面板，组件内状态会丢失')
    assert.ok(panel.includes("import { useStorage } from '@vueuse/core'"), '未引入 useStorage')
    assert.ok(panel.includes("useStorage('ranch_auto_place', false)"), 'autoPlace 未持久化到 localStorage')
    assert.ok(!panel.includes('const autoPlace = ref(false)'), 'autoPlace 仍是组件内 ref，切 tab 会复位')

    // 持久化后仍需真正参与购买请求与详情提示，别只存不用。
    assert.ok(panel.includes('autoPlace: place'), '购买请求未携带 autoPlace')
    assert.ok(panel.includes('v-model="autoPlace"'), '开关未绑定 autoPlace')
})

test('培育所/闪耀装扮自动化开关在设置页可见并已接线', () => {
    const form = read('web/src/components/settings/AutomationSettingsForm.vue')
    const setting = read('web/src/stores/setting.ts')
    const config = read('core/src/config/ranch-automation.ts')
    const automation = read('core/src/services/ranch/automation.ts')
    for (const key of ['ranch_lab_auto', 'ranch_decor_place', 'ranch_decor_gift']) {
        assert.ok(form.includes(`['${key}',`), `设置页缺少 ${key} 开关`)
        assert.ok(setting.includes(`${key}?: boolean`), `前端类型缺少 ${key}`)
        assert.ok(config.includes(`${key}:`), `后端默认配置缺少 ${key}`)
        assert.ok(automation.includes(`enabled('${key}')`), `后端自动化未消费 ${key}`)
    }
    assert.ok(automation.includes("act('ranch_lab_auto', 'research'"), '培育开关必须实际调用 research')
})
