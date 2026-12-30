<script setup lang="ts">
/**
 * auto 分区（原 RestaurantPanel.vue 里最后一个 `<template v-else>`——自动化组，整段搬出）。
 *
 * 纯搬移：模板一字未改，状态与动作全部来自父组件 provide 的 RestaurantPanelContext。
 */
import { inject } from 'vue'
import { RESTAURANT_PANEL_KEY } from '../panel-context'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import BaseTextarea from '@/components/ui/BaseTextarea.vue'
import { HIRE_HOURS_OPTIONS, HIRE_LIMIT_MAX, HIRE_ROLE_LABELS, HIRE_ROLE_OPTIONS } from '@/utils/restaurant-hire.mjs'

const {
  AUTO_SWITCH_GROUPS,
  RESTOCK_THRESHOLD_KEY,
  autoChangedItems,
  autoDirty,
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
  HIRE_FRIEND_KEY,
  hireRoles,
  savedHireLimitText,
  setHireHours,
  toggleHireRole,
  updateHireLimit,
} = inject(RESTAURANT_PANEL_KEY)!
</script>

<template>
  <div v-if="tabLoading" class="rest-state">
    <span class="rest-state__icon i-carbon-circle-dash is-spinning" aria-hidden="true" />
    <strong>读取自动化状态…</strong>
  </div>
  <template v-else-if="automation">
    <div class="rest-head">
      <div>
        <h1 class="rest-head__title">自动化</h1>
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
      <section v-for="group in AUTO_SWITCH_GROUPS" :key="group.key" class="rest-panel">
        <div class="rest-panel__head">
          <div>
            <h2>{{ group.title }}</h2>
            <p class="rest-panel__sub">{{ group.desc }}</p>
          </div>
          <div class="rs-pills">
            <span v-if="group.note" class="rs-pill is-warn">{{ group.note }}</span>
          </div>
        </div>

        <div class="rest-setting-list">
          <div v-for="item in group.items" :key="item.key" class="rest-setting">
            <div class="rest-setting__main">
              <strong>{{ item.label }}</strong>
              <span class="rest-setting__hint">检测：{{ item.hint }}</span>
            </div>
            <BaseSwitch
              :model-value="autoSettings[item.key] === true"
              :disabled="autoSettingsSaving"
              @update:model-value="setAutoSwitch(item.key, $event)"
            />
          </div>
        </div>
      </section>

      <section class="rest-panel">
        <div class="rest-panel__head">
          <div>
            <h2>送花好友名单</h2>
            <p class="rest-panel__sub">
              只给这里列出的好友送花；逗号、中文逗号、换行、空格都能分隔，按顺序保留前 {{ DECOR_GIFT_GIDS_MAX }} 个
            </p>
          </div>
          <div class="rs-pills">
            <span class="rs-pill is-line">已填 {{ decorGiftDraftGids.length }} / {{ DECOR_GIFT_GIDS_MAX }}</span>
            <span v-if="decorGiftDraftGids.length === 0" class="rs-pill is-warn">名单为空 · 送花步骤会跳过</span>
          </div>
        </div>

        <div class="rest-setting">
          <div class="rest-setting__main">
            <strong>好友 GID 列表</strong>
            <span class="rest-setting__hint">
              已保存 {{ decorGiftSavedGids.length }} 个；改完点保存生效，去重与非法值后端会再兜一次
            </span>
          </div>
          <div class="rest-stepper">
            <button
              type="button"
              class="btn btn--sm btn--primary"
              :disabled="!autoDirty || autoSettingsSaving"
              :title="autoDirty ? '保存自动化改动' : '没有未保存的改动'"
              @click="saveAutoSettings"
            >
              {{ autoSettingsSaving ? '保存中…' : '保存' }}
            </button>
          </div>
        </div>
        <BaseTextarea
          :model-value="decorGiftText"
          :rows="4"
          :disabled="autoSettingsSaving"
          placeholder="例如：1003918116, 1004903392"
          aria-label="送花好友 GID 列表"
          @update:model-value="setDecorGiftText"
        />
      </section>

      <section class="rest-panel">
        <div class="rest-panel__head">
          <div>
            <h2>自动雇佣参数</h2>
            <p class="rest-panel__sub">
              自动雇佣开启后按这些条件挑单次最优候选：特长增益 + 岗位对口优先，工资取所选时长档位；改完点保存生效
            </p>
          </div>
          <div class="rs-pills">
            <span class="rs-pill" :class="autoSettings.restaurant_auto_hire === true ? 'is-brand' : 'is-line'">
              {{ autoSettings.restaurant_auto_hire === true ? '自动雇佣已开' : '自动雇佣未开' }}
            </span>
            <span class="rs-pill is-line">已保存上限 {{ savedHireLimitText }}</span>
          </div>
        </div>

        <div class="rest-setting">
          <div class="rest-setting__main">
            <strong>招什么岗位</strong>
            <span class="rest-setting__hint">多选，至少保留一个；默认厨师 / 服务员 / 保安全选</span>
          </div>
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

        <div class="rest-setting">
          <div class="rest-setting__main">
            <strong>雇佣时长</strong>
            <span class="rest-setting__hint">服务端档位就是时长档：6 / 12 / 24 小时，档位越长工资越高</span>
          </div>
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

        <div class="rest-setting">
          <div class="rest-setting__main">
            <strong>单次工资上限</strong>
            <span class="rest-setting__hint">
              美食金币，0 = 不限；超过上限的候选档位会被跳过（同时受当前可用金币限制）
            </span>
          </div>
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

        <div class="rest-setting">
          <div class="rest-setting__main">
            <strong>允许雇好友</strong>
            <span class="rest-setting__hint">
              好友雇佣（source=2）按 gid 认人、无需员工编号；好友候选岗位可未定，按空缺岗位安排
            </span>
          </div>
          <BaseSwitch
            :model-value="autoSettings[HIRE_FRIEND_KEY] === true"
            :disabled="autoSettingsSaving"
            @update:model-value="setAutoSwitch(HIRE_FRIEND_KEY, $event)"
          />
        </div>
      </section>

      <section class="rest-panel">
        <div class="rest-panel__head">
          <div>
            <h2>补货与节奏</h2>
            <p class="rest-panel__sub">补货阈值决定「什么时候才值得补」，巡查间隔决定「多久看一次」；改完点保存生效</p>
          </div>
        </div>

        <div class="rest-setting">
          <div class="rest-setting__main">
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
          </div>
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
        <div class="rest-setting">
          <div class="rest-setting__main">
            <strong>巡查间隔</strong>
            <span class="rest-setting__hint">1 到 60 分钟，建议 10 到 20 分钟</span>
          </div>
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
            <button
              type="button"
              class="btn btn--sm btn--primary"
              :disabled="!autoDirty || autoSettingsSaving"
              :title="autoDirty ? '保存自动化改动' : '没有未保存的改动'"
              @click="saveAutoSettings"
            >
              {{ autoSettingsSaving ? '保存中…' : '保存' }}
            </button>
          </div>
        </div>
      </section>

      <section class="rest-panel">
        <div class="rest-panel__head">
          <div>
            <h2>可研发菜品</h2>
            <p class="rest-panel__sub">研发会按配方扣美食金币、占用研发槽；点「研发」手动开一道，或开上面「自动研发新菜」让巡查自动开（每轮最多一道）</p>
          </div>
          <div class="rs-pills">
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

      <div v-if="autoDirty" class="rest-savebar" role="status">
        <p>
          有 <b>{{ autoChangedItems.length }}</b> 项改动未保存
          <template v-if="autoChangedItems.length">（{{ autoChangedItems.join('、') }}）</template>
        </p>
        <div class="rest-savebar__acts">
          <button type="button" class="btn btn--sm" :disabled="autoSettingsSaving" @click="resetAutoSettings">撤销</button>
          <button type="button" class="btn btn--sm btn--primary" :disabled="autoSettingsSaving" @click="saveAutoSettings">
            {{ autoSettingsSaving ? '保存中…' : '保存' }}
          </button>
        </div>
      </div>
    </template>
    <p v-else-if="!autoSettingsLoading" class="rest-empty">自动化开关还没有同步，请点刷新重试</p>
  </template>
</template>
