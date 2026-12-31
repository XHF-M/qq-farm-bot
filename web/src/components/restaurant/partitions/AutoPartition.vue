<script setup lang="ts">
/**
 * auto 分区：餐厅自动化设置页。
 *
 * 布局（docs/design/automation-page/DESIGN-SPEC.md）：
 * 左侧分组目录（sticky）+ 右侧 6 张分组卡片；状态与动作仍全部来自父组件 provide 的 RestaurantPanelContext。
 * 开关分组来自 AUTO_SWITCH_GROUPS：orders / wage / task / share 合并为「日常运转」，
 * gift / hire 各自成卡并把开关提到卡头，study 独立成卡，补货阈值与巡查间隔合并为「补货与节奏」。
 */
import { computed, inject, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { RESTAURANT_PANEL_KEY } from '../panel-context'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import BaseTextarea from '@/components/ui/BaseTextarea.vue'
import { HIRE_HOURS_OPTIONS, HIRE_LIMIT_MAX, HIRE_ROLE_LABELS, HIRE_ROLE_OPTIONS } from '@/utils/restaurant-hire.mjs'

const {
  AUTO_SWITCH_GROUPS,
  RESTOCK_THRESHOLD_KEY,
  autoEnabledCount,
  autoRestockDueCount,
  autoSettings,
  autoSettingsError,
  autoSettingsLoaded,
  autoSettingsLoading,
  autoSettingsSaving,
  autoSwitchTotal,
  automation,
  busy,
  confirmResearch,
  researchingDishId,
  resetAutoSettings,
  restockSlotCount,
  saveAutoSettings,
  savedRestockThreshold,
  setAutoSwitch,
  tabLoading,
  updateAutoNumber,
  updateRestockThreshold,
  decorGiftText,
  setDecorGiftText,
  decorGiftDraftGids,
  decorGiftSavedGids,
  DECOR_GIFT_GIDS_MAX,
  giftFriends,
  giftFriendsLoading,
  giftFriendsError,
  loadGiftFriends,
  toggleDecorGiftGid,
  HIRE_FRIEND_KEY,
  hireRoles,
  savedHireLimitText,
  setHireHours,
  toggleHireRole,
  updateHireLimit,
  DISH_STRATEGY_KEY,
  DISH_FALLBACK_KEY,
  MAIN_DISH_KEY,
  SIDE_DISH_KEY,
  DISH_STRATEGY_OPTIONS,
  DISH_FALLBACK_OPTIONS,
  updateDishPolicyField,
  ensureRecipes,
  recipes,
} = inject(RESTAURANT_PANEL_KEY)!

// ---------- 策略换菜（二期）：选菜策略 / 指定菜（只改草稿，页面底部保存生效） ----------
const dishPolicyStrategy = computed(() => String(autoSettings.value[DISH_STRATEGY_KEY] || 'level'))
const dishPolicyFallback = computed(() => String(autoSettings.value[DISH_FALLBACK_KEY] || 'none'))
// 「指定菜品」下拉的选项来自菜谱缓存；没拉过就按需拉一次（免得选项永远只有「不调整」）。
watch(dishPolicyStrategy, (strategy) => {
  if (strategy === 'preferred') void ensureRecipes()
}, { immediate: true })
const dishPolicyMainDish = computed(() => Number(autoSettings.value[MAIN_DISH_KEY]) || 0)
const dishPolicySideDish = computed(() => Number(autoSettings.value[SIDE_DISH_KEY]) || 0)
/** 指定菜品可选项：已学会的同类菜（没学会选了也没用）+ 「不调整」。 */
function dishPolicyOptions(kind: 'main' | 'side') {
  const typeName = kind === 'main' ? '主餐' : '配餐'
  const seen = new Set<string>()
  const rows = (recipes.value?.groups || [])
    .flatMap(group => group.recipes || [])
    .filter(row => row.learned && row.dishType === typeName)
    .filter((row) => {
      const id = String(row.dishId)
      if (seen.has(id)) return false
      seen.add(id)
      return true
    })
    .map(row => ({
      value: Number(row.dishId),
      label: `${row.name || row.dishId}${row.unlockLevel ? ` · Lv.${row.unlockLevel}` : ''}`,
    }))
    .sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'))
  return [{ value: 0, label: '不调整' }, ...rows]
}
const dishPolicyMainOptions = computed(() => dishPolicyOptions('main'))
const dishPolicySideOptions = computed(() => dishPolicyOptions('side'))

const giftSearch = ref('')
const giftSelectedSet = computed(() => new Set(decorGiftDraftGids.value.map(gid => String(gid))))
const giftFriendGids = computed(() => new Set(giftFriends.value.map(friend => String(friend.gid))))
const giftFilteredFriends = computed(() => {
  const keyword = giftSearch.value.trim().toLowerCase()
  if (!keyword) return giftFriends.value
  return giftFriends.value.filter(friend =>
    String(friend.name || '').toLowerCase().includes(keyword) || String(friend.gid).includes(keyword),
  )
})
/** 已选但不在好友列表里的 GID（手填的 / 好友缓存没同步到）：单独列出来可移除，避免被悄悄丢掉。 */
const giftManualGids = computed(() => decorGiftDraftGids.value.filter(gid => !giftFriendGids.value.has(String(gid))))

// ---------- 分组重排：同一份 AUTO_SWITCH_GROUPS，只换摆放 ----------
const groupOf = (key: string) => AUTO_SWITCH_GROUPS.find(group => group.key === key)
const dailyItems = ['orders', 'wage', 'task'].flatMap(key => groupOf(key)?.items || [])
const shareGroup = groupOf('share')
const shareItems = shareGroup?.items || []
const giftGroup = groupOf('gift')
const giftItems = giftGroup?.items || []
const hireGroup = groupOf('hire')
const hireItems = hireGroup?.items || []
const studyGroup = groupOf('study')
const studyItems = studyGroup?.items || []
const tradeItems = [...giftItems, ...hireItems]

const countOn = (items: Array<{ key: string }>) => items.filter(item => autoSettings.value[item.key] === true).length
const dailyOn = computed(() => countOn([...dailyItems, ...shareItems]))
const dailyTotal = dailyItems.length + shareItems.length
const tradeOn = computed(() => countOn(tradeItems))
const studyOn = computed(() => countOn(studyItems))

const AUTO_NAV_TARGETS: Record<string, string> = {
  daily: 'auto-daily',
  trade: 'auto-gift',
  study: 'auto-study',
  pace: 'auto-pace',
}
const autoNavItems = computed(() => [
  { key: 'daily', label: '日常运转', count: `${dailyOn.value} / ${dailyTotal}` },
  { key: 'trade', label: '送花与雇佣', count: `${tradeOn.value} / ${tradeItems.length}` },
  { key: 'study', label: '偷学', count: `${studyOn.value} / ${studyItems.length}` },
  { key: 'pace', label: '节奏与研发', count: '' },
])
const activeNav = ref('daily')

function jumpAutoSection(key: string) {
  activeNav.value = key
  document.getElementById(AUTO_NAV_TARGETS[key] || '')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

let autoNavObserver: IntersectionObserver | null = null
const AUTO_SECTION_IDS = ['auto-daily', 'auto-gift', 'auto-hire', 'auto-study', 'auto-pace', 'auto-research']
const AUTO_SECTION_NAV: Record<string, string> = {
  'auto-daily': 'daily',
  'auto-gift': 'trade',
  'auto-hire': 'trade',
  'auto-study': 'study',
  'auto-pace': 'pace',
  'auto-research': 'pace',
}
function observeAutoSections() {
  autoNavObserver?.disconnect()
  if (typeof IntersectionObserver === 'undefined') return
  autoNavObserver = new IntersectionObserver((entries) => {
    const visible = entries
      .filter(entry => entry.isIntersecting)
      .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
    const navKey = visible?.target?.id ? AUTO_SECTION_NAV[visible.target.id] : ''
    if (navKey) activeNav.value = navKey
  }, { rootMargin: '-80px 0px -55% 0px', threshold: 0 })
  for (const id of AUTO_SECTION_IDS) {
    const el = document.getElementById(id)
    if (el) autoNavObserver.observe(el)
  }
}
watch(() => autoSettingsLoaded.value, (loaded) => {
  if (loaded) nextTick(() => observeAutoSections())
}, { immediate: true })
onBeforeUnmount(() => autoNavObserver?.disconnect())
</script>

<template>
  <div v-if="tabLoading" class="rest-state">
    <span class="rest-state__icon i-carbon-circle-dash is-spinning" aria-hidden="true" />
    <strong>读取自动化状态…</strong>
  </div>
  <template v-else-if="automation">
    <div class="rest-head">
      <div>
        <p class="rest-head__desc">每个开关都写了执行前检测。检测不满足就不发包，也不会刷日志。</p>
      </div>
      <div class="rs-pills">
        <span class="rs-pill is-brand">已开 {{ autoEnabledCount }} / {{ autoSwitchTotal }}</span>
        <span class="rs-pill is-line">巡查 {{ autoSettings.restaurant_check_minutes || 10 }} 到 {{ autoSettings.restaurant_check_max_minutes || 20 }} 分钟随机</span>
      </div>
    </div>

    <p v-if="autoSettingsError" class="rest-msg is-error" role="alert">
      <span class="i-carbon-warning-alt" aria-hidden="true" />
      <span>{{ autoSettingsError }}</span>
    </p>
    <div v-if="autoSettingsLoading && !autoSettingsLoaded" class="rest-state">
      <span class="rest-state__icon i-carbon-circle-dash is-spinning" aria-hidden="true" />
      <strong>读取自动化开关…</strong>
    </div>
    <template v-else-if="autoSettingsLoaded">
      <div class="rest-auto-layout">
        <aside class="rest-auto-nav" aria-label="自动化分组">
          <button
            v-for="item in autoNavItems"
            :key="item.key"
            type="button"
            class="rest-auto-nav__item"
            :class="{ 'is-active': activeNav === item.key }"
            :aria-current="activeNav === item.key ? 'true' : undefined"
            @click="jumpAutoSection(item.key)"
          >
            <span>{{ item.label }}</span>
            <span v-if="item.count" class="rest-auto-nav__count">{{ item.count }}</span>
          </button>
          <p class="rest-auto-nav__tip">改动后点页面底部保存</p>
        </aside>

        <div class="rest-auto-content">
          <!-- 日常运转：订单与补货 + 工资 + 任务 + 每日分享 -->
          <section id="auto-daily" class="rest-panel">
            <div class="rest-panel__head">
              <div>
                <h2>日常运转</h2>
                <p class="rest-panel__sub">默认开：订单、任务、工资与每日分享。每项执行前都有检测，不满足就不发包。</p>
              </div>
              <div class="rest-auto-headright">
                <span class="rs-pill is-brand">已开 {{ dailyOn }} / {{ dailyTotal }}</span>
              </div>
            </div>
            <div class="rest-auto-switchgrid">
              <div v-for="item in dailyItems" :key="item.key" class="rest-auto-switch">
                <div class="rest-auto-switch__text">
                  <strong>{{ item.label }}</strong>
                  <span :title="`检测：${item.hint}`">检测：{{ item.hint }}</span>
                </div>
                <BaseSwitch
                  :model-value="autoSettings[item.key] === true"
                  :disabled="autoSettingsSaving"
                  @update:model-value="setAutoSwitch(item.key, $event)"
                />
              </div>
              <div v-for="item in shareItems" :key="item.key" class="rest-auto-switch rest-auto-switch--wide">
                <div class="rest-auto-switch__text">
                  <strong>{{ item.label }}<span class="rest-auto-tag">默认关</span></strong>
                  <span :title="`检测：${item.hint}`">检测：{{ item.hint }}</span>
                </div>
                <BaseSwitch
                  :model-value="autoSettings[item.key] === true"
                  :disabled="autoSettingsSaving"
                  @update:model-value="setAutoSwitch(item.key, $event)"
                />
              </div>
            </div>
            <p v-if="shareGroup" class="rest-auto-note">每日分享礼包默认关闭，开启后每天上报分享并领奖一次。</p>
          </section>

          <!-- 送花给好友：开关在卡头，名单在卡内 -->
          <section id="auto-gift" class="rest-panel">
            <div class="rest-panel__head">
              <div>
                <h2>{{ giftGroup?.title || '送花给好友' }}</h2>
                <p class="rest-panel__sub">{{ giftGroup?.desc }}</p>
              </div>
              <div class="rest-auto-headright">
                <span v-if="giftGroup?.note" class="rs-pill is-warn">{{ giftGroup.note }}</span>
                <BaseSwitch
                  v-for="item in giftItems"
                  :key="item.key"
                  :model-value="autoSettings[item.key] === true"
                  :disabled="autoSettingsSaving"
                  :aria-label="item.label"
                  @update:model-value="setAutoSwitch(item.key, $event)"
                />
              </div>
            </div>

            <div class="rest-setting">
              <div class="rest-setting__main">
                <strong>从好友里选</strong>
                <span class="rest-setting__hint">
                  已保存 {{ decorGiftSavedGids.length }} 个；勾选只是改草稿，点页面底部保存生效
                </span>
              </div>
              <div class="rest-gift-pick">
                <BaseInput
                  :model-value="giftSearch"
                  clearable
                  placeholder="搜好友名字或 GID"
                  aria-label="搜索好友"
                  @update:model-value="giftSearch = String($event ?? '')"
                />
                <button type="button" class="btn btn--sm btn--ghost" :disabled="giftFriendsLoading" @click="loadGiftFriends(true)">
                  {{ giftFriendsLoading ? '读取中…' : '刷新好友' }}
                </button>
              </div>
            </div>

            <div class="rest-auto-giftstatus">
              <span class="rs-pill is-line">已选 {{ decorGiftDraftGids.length }} / {{ DECOR_GIFT_GIDS_MAX }}</span>
              <span v-if="decorGiftDraftGids.length === 0" class="rs-pill is-warn">名单为空 · 送花步骤会跳过</span>
            </div>

            <div v-if="giftFriendsLoading && !giftFriends.length" class="rest-state rest-state--inline">
              <span class="rest-state__icon i-carbon-circle-dash is-spinning" aria-hidden="true" />
              <strong>读取好友…</strong>
            </div>
            <p v-else-if="giftFriendsError && !giftFriends.length" class="rest-empty">{{ giftFriendsError }}</p>
            <p v-else-if="!giftFilteredFriends.length" class="rest-empty">没有匹配的好友</p>
            <div v-else class="rs-pills rest-study__friends rest-gift-friends">
              <button
                v-for="friend in giftFilteredFriends"
                :key="friend.gid"
                type="button"
                class="btn btn--sm"
                :class="{ 'is-picked': giftSelectedSet.has(String(friend.gid)) }"
                :disabled="autoSettingsSaving"
                @click="toggleDecorGiftGid(String(friend.gid))"
              >
                <span class="rest-gift-avatar" aria-hidden="true">{{ String(friend.name || friend.gid).slice(0, 1) }}</span>
                {{ friend.name || friend.gid }}
                <span class="rest-gift-gid">{{ friend.gid }}</span>
              </button>
            </div>

            <div v-if="giftManualGids.length" class="rest-gift-manual">
              <span class="rest-setting__hint">不在好友列表里的已选 GID（点一下移除）：</span>
              <div class="rs-pills">
                <button
                  v-for="gid in giftManualGids"
                  :key="gid"
                  type="button"
                  class="btn btn--sm is-picked"
                  @click="toggleDecorGiftGid(gid)"
                >
                  {{ gid }} ×
                </button>
              </div>
            </div>

            <details class="rest-auto-manual">
              <summary>手动 GID（可选）</summary>
              <p class="rest-setting__hint">
                与上面的勾选是同一份名单，改这里会同步勾选状态；去重与非法值后端会再兜一次
              </p>
              <BaseTextarea
                :model-value="decorGiftText"
                :rows="3"
                :disabled="autoSettingsSaving"
                placeholder="例如：1003918116, 1004903392"
                aria-label="送花好友 GID 列表"
                @update:model-value="setDecorGiftText"
              />
            </details>

            <p v-for="item in giftItems" :key="`note-${item.key}`" class="rest-auto-note">检测：{{ item.hint }}</p>
          </section>

          <!-- 自动雇佣：开关在卡头，参数两列 -->
          <section id="auto-hire" class="rest-panel">
            <div class="rest-panel__head">
              <div>
                <h2>{{ hireGroup?.title || '自动雇佣' }}</h2>
                <p class="rest-panel__sub">{{ hireGroup?.desc }}</p>
              </div>
              <div class="rest-auto-headright">
                <span class="rs-pill" :class="autoSettings.restaurant_auto_hire === true ? 'is-brand' : 'is-line'">
                  {{ autoSettings.restaurant_auto_hire === true ? '自动雇佣已开' : '自动雇佣未开' }}
                </span>
                <span class="rs-pill is-line">已保存上限 {{ savedHireLimitText }}</span>
                <BaseSwitch
                  v-for="item in hireItems"
                  :key="item.key"
                  :model-value="autoSettings[item.key] === true"
                  :disabled="autoSettingsSaving"
                  :aria-label="item.label"
                  @update:model-value="setAutoSwitch(item.key, $event)"
                />
              </div>
            </div>

            <div class="rest-auto-params">
              <div class="rest-auto-param">
                <strong>招什么岗位</strong>
                <span class="rest-setting__hint">多选，至少保留一个；默认厨师 / 服务员 / 保安全选</span>
                <div class="rest-auto-param__controls">
                  <div class="rest-stepper">
                    <button
                      v-for="role in HIRE_ROLE_OPTIONS"
                      :key="role"
                      type="button"
                      class="btn btn--sm"
                      :class="{ 'btn--primary': hireRoles.includes(role) }"
                      :aria-pressed="hireRoles.includes(role)"
                      :disabled="autoSettingsSaving"
                      @click="toggleHireRole(role)"
                    >
                      {{ HIRE_ROLE_LABELS[role] }}
                    </button>
                  </div>
                </div>
              </div>

              <div class="rest-auto-param">
                <strong>雇佣时长</strong>
                <span class="rest-setting__hint">服务端档位就是时长档：6 / 12 / 24 小时，档位越长工资越高</span>
                <div class="rest-auto-param__controls">
                  <div class="rest-stepper">
                    <button
                      v-for="hours in HIRE_HOURS_OPTIONS"
                      :key="hours"
                      type="button"
                      class="btn btn--sm"
                      :class="{ 'btn--primary': Number(autoSettings.restaurant_hire_hours) === hours }"
                      :aria-pressed="Number(autoSettings.restaurant_hire_hours) === hours"
                      :disabled="autoSettingsSaving"
                      @click="setHireHours(hours)"
                    >
                      {{ hours }} 小时
                    </button>
                  </div>
                </div>
              </div>

              <div class="rest-auto-param">
                <strong>单次工资上限</strong>
                <span class="rest-setting__hint">
                  美食金币，0 = 不限；超过上限的候选档位会被跳过（同时受当前可用金币限制）
                </span>
                <div class="rest-auto-param__controls">
                  <div class="rest-stepper">
                    <BaseInput
                      type="number"
                      :min="0"
                      :max="HIRE_LIMIT_MAX"
                      :precision="0"
                      :step="100"
                      :disabled="autoSettingsSaving"
                      aria-label="单次工资上限"
                      :model-value="autoSettings.restaurant_hire_limit ?? 0"
                      @update:model-value="updateHireLimit($event)"
                    />
                    <span class="rest-setting__hint">金币</span>
                  </div>
                </div>
              </div>

              <div class="rest-auto-param">
                <strong>允许雇好友</strong>
                <span class="rest-setting__hint">
                  好友雇佣（source=2）按 gid 认人、无需员工编号；好友候选岗位可未定，按空缺岗位安排
                </span>
                <div class="rest-auto-param__controls">
                  <BaseSwitch
                    :model-value="autoSettings[HIRE_FRIEND_KEY] === true"
                    :disabled="autoSettingsSaving"
                    @update:model-value="setAutoSwitch(HIRE_FRIEND_KEY, $event)"
                  />
                </div>
              </div>
            </div>

            <p v-for="item in hireItems" :key="`note-${item.key}`" class="rest-auto-note">检测：{{ item.hint }}</p>
          </section>

          <!-- 偷学 -->
          <section id="auto-study" class="rest-panel">
            <div class="rest-panel__head">
              <div>
                <h2>{{ studyGroup?.title || '偷学' }}</h2>
                <p class="rest-panel__sub">{{ studyGroup?.desc }}</p>
              </div>
              <div class="rest-auto-headright">
                <span v-if="studyGroup?.note" class="rs-pill is-warn">{{ studyGroup.note }}</span>
                <span class="rs-pill is-brand">已开 {{ studyOn }} / {{ studyItems.length }}</span>
              </div>
            </div>
            <div class="rest-auto-switchgrid">
              <div
                v-for="(item, index) in studyItems"
                :key="item.key"
                class="rest-auto-switch"
                :class="{ 'rest-auto-switch--wide': studyItems.length % 2 === 1 && index === studyItems.length - 1 }"
              >
                <div class="rest-auto-switch__text">
                  <strong>{{ item.label }}</strong>
                  <span :title="`检测：${item.hint}`">检测：{{ item.hint }}</span>
                </div>
                <BaseSwitch
                  :model-value="autoSettings[item.key] === true"
                  :disabled="autoSettingsSaving"
                  @update:model-value="setAutoSwitch(item.key, $event)"
                />
              </div>
            </div>
          </section>

          <!-- 补货与节奏 -->
          <section id="auto-pace" class="rest-panel">
            <div class="rest-panel__head">
              <div>
                <h2>补货与节奏</h2>
                <p class="rest-panel__sub">补货阈值决定「什么时候才值得补」，巡查间隔决定「多久看一次」；改完点保存生效</p>
              </div>
            </div>
            <div class="rest-auto-params">
              <div class="rest-auto-param">
                <strong>补货阈值</strong>
                <span class="rest-setting__hint">
                  库存低于该百分比才补货，0 表示不满就补
                  <template v-if="savedRestockThreshold > 0">
                    · 当前阈值 {{ savedRestockThreshold }}%，这一轮会补 {{ autoRestockDueCount }} 个槽位
                  </template>
                  <template v-else>
                    · 当前阈值 0%，不满的 {{ restockSlotCount }} 个槽位都会被补
                  </template>
                </span>
                <div class="rest-auto-param__controls">
                  <div class="rest-stepper">
                    <BaseInput
                      type="number"
                      :min="0"
                      :max="99"
                      :precision="0"
                      :step="1"
                      :disabled="autoSettingsSaving"
                      aria-label="补货阈值百分比"
                      :model-value="autoSettings[RESTOCK_THRESHOLD_KEY] ?? 0"
                      @update:model-value="updateRestockThreshold($event)"
                    />
                    <span class="rest-setting__hint">%</span>
                  </div>
                </div>
              </div>
              <div class="rest-auto-param">
                <strong>巡查间隔</strong>
                <span class="rest-setting__hint">1 到 60 分钟，建议 10 到 20 分钟</span>
                <div class="rest-auto-param__controls">
                  <div class="rest-stepper">
                    <BaseInput
                      type="number"
                      :min="1"
                      :max="60"
                      :precision="0"
                      :step="1"
                      :disabled="autoSettingsSaving"
                      aria-label="最小间隔"
                      :model-value="autoSettings.restaurant_check_minutes"
                      @update:model-value="updateAutoNumber('restaurant_check_minutes', $event)"
                    />
                    <span>至</span>
                    <BaseInput
                      type="number"
                      :min="1"
                      :max="60"
                      :precision="0"
                      :step="1"
                      :disabled="autoSettingsSaving"
                      aria-label="最大间隔"
                      :model-value="autoSettings.restaurant_check_max_minutes"
                      @update:model-value="updateAutoNumber('restaurant_check_max_minutes', $event)"
                    />
                    <span class="rest-setting__hint">分钟</span>
                  </div>
                </div>
              </div>
            </div>

            <div class="rest-auto-params rest-auto-params--dish">
              <div class="rest-auto-param">
                <strong>选菜策略</strong>
                <span class="rest-setting__hint">
                  只对「策略换菜」生效：从已学会未上架的菜里按该维度挑最优，换主餐/配餐售价最低且已售罄的槽（不比当前强不换）
                </span>
                <div class="rest-auto-param__controls">
                  <BaseSelect
                    :model-value="dishPolicyStrategy"
                    :options="DISH_STRATEGY_OPTIONS"
                    :disabled="autoSettingsSaving"
                    aria-label="选菜策略"
                    @update:model-value="updateDishPolicyField(DISH_STRATEGY_KEY, String($event ?? 'level'))"
                  />
                </div>
              </div>
              <template v-if="dishPolicyStrategy === 'preferred'">
                <div class="rest-auto-param">
                  <strong>指定主菜</strong>
                  <span class="rest-setting__hint">选「不调整」= 主餐这一类不换</span>
                  <div class="rest-auto-param__controls">
                    <BaseSelect
                      :model-value="dishPolicyMainDish"
                      :options="dishPolicyMainOptions"
                      filterable
                      :disabled="autoSettingsSaving"
                      aria-label="指定主菜"
                      @update:model-value="updateDishPolicyField(MAIN_DISH_KEY, Number($event ?? 0))"
                    />
                  </div>
                </div>
                <div class="rest-auto-param">
                  <strong>指定配餐</strong>
                  <span class="rest-setting__hint">选「不调整」= 配餐这一类不换</span>
                  <div class="rest-auto-param__controls">
                    <BaseSelect
                      :model-value="dishPolicySideDish"
                      :options="dishPolicySideOptions"
                      filterable
                      :disabled="autoSettingsSaving"
                      aria-label="指定配餐"
                      @update:model-value="updateDishPolicyField(SIDE_DISH_KEY, Number($event ?? 0))"
                    />
                  </div>
                </div>
                <div class="rest-auto-param">
                  <strong>指定菜不可用时</strong>
                  <span class="rest-setting__hint">指定菜没学会/已被别的槽占用/等级不够时怎么办；「保留当前槽位」= 不换</span>
                  <div class="rest-auto-param__controls">
                    <BaseSelect
                      :model-value="dishPolicyFallback"
                      :options="DISH_FALLBACK_OPTIONS"
                      :disabled="autoSettingsSaving"
                      aria-label="指定菜备选策略"
                      @update:model-value="updateDishPolicyField(DISH_FALLBACK_KEY, String($event ?? 'none'))"
                    />
                  </div>
                </div>
              </template>
            </div>
          </section>

          <!-- 可研发菜品 -->
          <section id="auto-research" class="rest-panel">
            <div class="rest-panel__head">
              <div>
                <h2>可研发菜品</h2>
                <p class="rest-panel__sub">研发会按配方扣美食金币、占用研发槽；点「研发」手动开一道，或开上面「自动研发新菜」让巡查自动开（每轮最多一道）</p>
              </div>
              <div class="rest-auto-headright">
                <span class="rs-pill is-line">可研发 {{ (automation?.researchable || []).length }} 道</span>
                <span v-if="(automation?.researchingCount || 0) > 0" class="rs-pill is-warn">研发中 {{ automation?.researchingCount }} 道</span>
              </div>
            </div>
            <div v-if="(automation?.researchable || []).length" class="rest-setting-list">
              <div v-for="dish in automation?.researchable || []" :key="dish.dishId" class="rest-setting">
                <div class="rest-setting__main">
                  <strong>{{ dish.name || dish.dishId }}</strong>
                  <span class="rest-setting__hint">Lv.{{ dish.unlockLevel || '?' }} 解锁 · dishId {{ dish.dishId }}</span>
                </div>
                <button
                  type="button"
                  class="btn btn--sm"
                  :disabled="busy || researchingDishId === dish.dishId"
                  @click="confirmResearch({ dishId: dish.dishId, name: dish.name } as any)"
                >
                  {{ researchingDishId === dish.dishId ? '研发中…' : '研发' }}
                </button>
              </div>
            </div>
            <p v-else class="rest-setting__hint">
              当前没有可研发的菜：研发只开放当前菜系里已解锁、配置有研发配方的菜；不在当前菜系/已学会/研发中都不算。
            </p>
          </section>

          <div class="rest-saveacts" role="group" aria-label="自动化设置保存">
            <button type="button" class="btn btn--sm" :disabled="autoSettingsSaving" @click="resetAutoSettings">取消</button>
            <button type="button" class="btn btn--sm btn--primary" :disabled="autoSettingsSaving" @click="saveAutoSettings">
              {{ autoSettingsSaving ? '保存中…' : '保存' }}
            </button>
          </div>
        </div>
      </div>
    </template>
    <p v-else-if="!autoSettingsLoading" class="rest-empty">自动化开关还没有同步，请点刷新重试</p>
  </template>
</template>
