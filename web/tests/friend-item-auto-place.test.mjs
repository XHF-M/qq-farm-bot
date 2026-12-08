import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8')

test('自动投放道具：配置字段贯通前端 store 与设置表单', () => {
    const store = read('web/src/stores/setting.ts')
    const form = read('web/src/components/settings/AutomationSettingsForm.vue')
    const settings = read('web/src/views/Settings.vue')

    // 三个顶层字段必须能保存：只加 automation 开关的话，白名单/道具/间隔会被 store 的保存白名单丢掉。
    for (const field of ['friendItemAutoPlaceGids', 'friendItemAutoPlaceItemIds', 'friendItemAutoPlaceIntervalMinutes']) {
        assert.ok(store.includes(field), `setting store 缺少 ${field}`)
        assert.ok(store.includes(`'${field}'`), `${field} 未加入保存白名单`)
        assert.ok(settings.includes(field), `Settings.vue 未同步 ${field}`)
    }

    assert.ok(store.includes('friend_item_auto_place?: boolean'))
    assert.ok(form.includes('v-model="settings.automation.friend_item_auto_place"'), '设置页缺少自动投放总开关')
    assert.ok(form.includes('v-model:value="settings.friendItemAutoPlaceGids"'), '设置页缺少好友白名单多选')
    assert.ok(form.includes('v-model:value="settings.friendItemAutoPlaceItemIds"'), '设置页缺少道具多选')
})

test('自动投放道具：好友下拉必须有数据源（Settings.vue 传 accountId/connected）', () => {
    const form = read('web/src/components/settings/AutomationSettingsForm.vue')
    const settingsView = read('web/src/views/Settings.vue')

    // 组件只有拿到 accountId + connected 才会拉好友列表；漏传会导致下拉永远「无数据」。
    assert.ok(form.includes('props.accountId && props.connected') || form.includes('loadFriendOptions'),
        '组件缺少按账号加载好友列表的逻辑')
    assert.ok(/<AutomationSettingsForm[\s\S]*?:account-id=/.test(settingsView),
        'Settings.vue 未传 account-id，好友下拉会无数据')
    assert.ok(/<AutomationSettingsForm[\s\S]*?:connected=/.test(settingsView),
        'Settings.vue 未传 connected，好友下拉会无数据')
})

test('自动投放道具：后端按白名单 + 库存清单 + 上限约束执行', () => {
    const scheduler = read('core/src/services/friend/scheduler.ts')
    const config = read('core/src/models/store/account-config.ts')

    // 白名单/道具/间隔配置必须由后端提供，否则定时逻辑拿不到。
    assert.ok(config.includes('getFriendItemAutoPlaceConfig'))

    // 三项缺一不可：空白名单不动作，空道具列表不动作。
    assert.ok(scheduler.includes('if (!cfg.gids.length || !cfg.itemIds.length) return;'))
    assert.ok(scheduler.includes('friendGids.has(gid) && !blacklist.has(gid) && canScanFriend(gid)'),
        '白名单必须再过一遍好友/黑名单/可扫描校验')

    // 复用既有投放服务，不能新写一套协议调用。
    assert.ok(scheduler.includes('require(\'../friend-interaction-items\')'))
    assert.ok(scheduler.includes('useFriendFarmInteractionItem(gid, itemId, false)'))

    // 撞上限只记日志，绝不代清。
    assert.ok(scheduler.includes('result?.limitReached'))

    // 偷菜/帮忙/捣乱全关时，投放开关仍能让巡查循环启动。
    assert.ok(scheduler.includes('effectiveBadEnabled || itemPlaceEnabled'))
})
