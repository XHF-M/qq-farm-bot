<script setup lang="ts">
/**
 * 餐厅自动化的开关卡片。
 *
 * 农场空间（设置 → 自动控制）和餐厅空间（自动化分区）共用同一组开关与巡查间隔，
 * 抽出来避免两处各写一遍导致文案/默认值不同步。纯展示组件，状态由父级持有。
 */
import { computed, ref, watch } from 'vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import BaseTextarea from '@/components/ui/BaseTextarea.vue'
import { DECOR_GIFT_GIDS_MAX, decorGiftGidsText, normalizeDecorGiftGids } from '@/utils/restaurant-gift-gids.mjs'
import {
  HIRE_HOURS_OPTIONS,
  HIRE_LIMIT_MAX,
  HIRE_ROLE_LABELS,
  HIRE_ROLE_OPTIONS,
  normalizeHireHours,
  normalizeHireLimit,
  normalizeHireRoles,
} from '@/utils/restaurant-hire.mjs'

const props = withDefaults(defineProps<{
  modelValue: Record<string, any>
  disabled?: boolean
  /** 嵌在别的面板里时不画外层卡片（餐厅面板自带 rest-panel）。 */
  flat?: boolean
  /** 餐厅任务完成度快照（来自 /api/restaurant/tasks）。账号离线时为 null，只显示开关不显示进度。 */
  taskProgress?: {
    growth: { taskName: string, progress: number, totalProgress: number } | null
    daily: { completedCount: number, totalCount: number, doneToday: boolean } | null
  } | null
}>(), { disabled: false, flat: false, taskProgress: null })

const emit = defineEmits<{ 'update:modelValue': [value: Record<string, any>] }>()

const SWITCHES: Array<[string, string]> = [
  ['restaurant_auto_daily_share', '每日分享礼包'],
  ['restaurant_auto_gift_decor', '自动给指定好友送餐厅鲜花'],
  ['restaurant_auto_claim_offline', '自动领离线收益'],
  ['restaurant_auto_process_orders', '自动结算到点订单'],
  ['restaurant_auto_restock', '自动全部补货'],
  ['restaurant_auto_clean_trash', '自动清垃圾'],
  ['restaurant_auto_claim_wage', '自动领工资'],
]

/** 偷学四开关：都是真实经济/社交动作，单独分组并默认关闭。 */
const STUDY_SWITCHES: Array<[string, string]> = [
  ['restaurant_auto_study_recall', '自动召回（到点结算学分）'],
  ['restaurant_auto_study_tuition', '自动交学费（落账 pending 学分）'],
  ['restaurant_auto_study_expose', '自动曝光偷学者'],
  ['restaurant_auto_study_dispatch', '自动派学（挑好友的菜去学）'],
  ['restaurant_auto_study_fast', '极速偷师（跨好友择优 + 学完准点唤醒）'],
]

const CHECK_MIN_KEY = 'restaurant_check_minutes'
const CHECK_MAX_KEY = 'restaurant_check_max_minutes'
const RESTOCK_THRESHOLD_KEY = 'restaurant_restock_threshold_percent'
const DECOR_GIFT_GIDS_KEY = 'restaurant_decor_gift_gids'
const HIRE_SWITCH_KEY = 'restaurant_auto_hire'
const HIRE_ROLES_KEY = 'restaurant_hire_roles'
const HIRE_HOURS_KEY = 'restaurant_hire_hours'
const HIRE_LIMIT_KEY = 'restaurant_hire_limit'
const HIRE_FRIEND_KEY = 'restaurant_hire_friend'

const hireRoles = computed(() => normalizeHireRoles(props.modelValue[HIRE_ROLES_KEY]))
const hireHours = computed(() => normalizeHireHours(props.modelValue[HIRE_HOURS_KEY]))

function toggleHireRole(role: number) {
  const current = hireRoles.value
  const next = current.includes(role) ? current.filter(item => item !== role) : [...current, role]
  if (!next.length) return
  setValue(HIRE_ROLES_KEY, normalizeHireRoles(next))
}

function setHireHours(hours: number) {
  setValue(HIRE_HOURS_KEY, normalizeHireHours(hours))
}

function setHireLimit(value: string | number | undefined) {
  if (value === undefined || value === '') {
    setValue(HIRE_LIMIT_KEY, 0)
    return
  }
  const number = Number(value)
  if (!Number.isFinite(number)) return
  setValue(HIRE_LIMIT_KEY, normalizeHireLimit(number))
}

/**
 * 送花好友名单的文本草稿：配置里存数组，界面上按逗号分隔编辑。
 * 输入过程中不回写归一化结果（否则刚敲的逗号/半截 gid 会被吃掉），
 * 只把解析后的数组 emit 给父级，父级保存时再落盘。
 */
const decorGiftText = ref(decorGiftGidsText(props.modelValue[DECOR_GIFT_GIDS_KEY]))
const decorGiftCount = computed(() => normalizeDecorGiftGids(decorGiftText.value).length)
watch(() => props.modelValue[DECOR_GIFT_GIDS_KEY], (value) => {
  if (decorGiftGidsText(value) !== decorGiftGidsText(decorGiftText.value))
    decorGiftText.value = decorGiftGidsText(value)
})

function setDecorGiftText(value: string | null | undefined) {
  decorGiftText.value = String(value ?? '')
  setValue(DECOR_GIFT_GIDS_KEY, normalizeDecorGiftGids(decorGiftText.value))
}

/**
 * 任务开关：餐厅自己的一套任务（global_scene_id=3）。
 * 成长链 500001–500426、每日 600001–600003，跟农场主线（90001–101141）完全是两套，
 * 后端的 claimRestaurantTasks 只按 id 段挑，不会把「等级提升至138级」这类农场任务带过来。
 */
const TASK_SWITCHES: Array<[string, string]> = [
  ['restaurant_auto_task_growth', '自动领餐厅成长任务'],
  ['restaurant_auto_task_daily', '自动领餐厅每日任务'],
]

const growthProgress = computed(() => {
  const growth = props.taskProgress?.growth
  if (!growth) return ''
  const total = Math.max(0, Number(growth.totalProgress) || 0)
  const current = Math.max(0, Number(growth.progress) || 0)
  return total > 0 ? `${Math.min(current, total)}/${total}` : ''
})

const growthPercent = computed(() => {
  const growth = props.taskProgress?.growth
  if (!growth) return 0
  const total = Math.max(0, Number(growth.totalProgress) || 0)
  const current = Math.max(0, Number(growth.progress) || 0)
  return total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0
})

const dailyProgress = computed(() => {
  const daily = props.taskProgress?.daily
  if (!daily) return ''
  return `${Math.max(0, Number(daily.completedCount) || 0)}/${Math.max(0, Number(daily.totalCount) || 0)}`
})

const dailyPercent = computed(() => {
  const daily = props.taskProgress?.daily
  if (!daily) return 0
  const total = Math.max(0, Number(daily.totalCount) || 0)
  const done = Math.max(0, Number(daily.completedCount) || 0)
  return total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0
})

const checkMin = computed(() => {
  const value = Math.round(Number(props.modelValue[CHECK_MIN_KEY]))
  return Number.isFinite(value) && value > 0 ? Math.min(60, Math.max(1, value)) : 10
})
const checkMax = computed(() => {
  const value = Math.round(Number(props.modelValue[CHECK_MAX_KEY]))
  return Number.isFinite(value) && value > 0 ? Math.min(60, Math.max(checkMin.value, value)) : Math.max(checkMin.value, 20)
})
const checkSummary = computed(() => (
  checkMax.value <= checkMin.value ? `固定 ${checkMin.value} 分钟` : `${checkMin.value} ~ ${checkMax.value} 分钟随机`
))

function setValue(key: string, value: boolean | number | string[] | number[]) {
  emit('update:modelValue', { ...props.modelValue, [key]: value })
}

function setMinutes(key: string, value: string | number | undefined) {
  if (value === undefined || value === '') return
  const number = Math.round(Number(value))
  if (!Number.isFinite(number) || number <= 0) return
  setValue(key, Math.min(60, Math.max(1, number)))
}

function setRestockThreshold(value: string | number | undefined) {
  if (value === undefined || value === '') return
  const number = Math.round(Number(value))
  if (!Number.isFinite(number)) return
  setValue(RESTOCK_THRESHOLD_KEY, Math.min(99, Math.max(0, number)))
}
</script>

<template>
  <section :class="flat ? '' : 'farm-card rounded-2xl p-4'">
    <div class="mb-4 flex items-start gap-3">
      <div class="h-9 w-9 flex shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-900/25 dark:text-amber-400">
        <span class="i-carbon-restaurant text-xl" />
      </div>
      <div>
        <h4 class="text-base text-gray-900 font-bold dark:text-gray-100">
          日常餐厅
        </h4>
        <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
          常驻玩法：结算订单、补货、清垃圾、领工资（巡查间隔 {{ checkSummary }}）
        </p>
      </div>
    </div>

    <div class="mb-3 rounded-xl border border-gray-200/70 p-3 dark:border-gray-700/60">
      <div class="mb-2 flex flex-wrap items-center gap-2">
        <span class="text-sm text-gray-800 font-semibold dark:text-gray-100">自动补货阈值</span>
        <span class="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-700 dark:bg-amber-900/25 dark:text-amber-300">
          0 = 不满就补
        </span>
      </div>
      <BaseInput
        :model-value="modelValue[RESTOCK_THRESHOLD_KEY] ?? 0"
        class="w-full sm:max-w-xs"
        label="补货阈值（库存占比 %）"
        type="number"
        min="0"
        max="99"
        step="1"
        :disabled="disabled"
        @update:model-value="(v: string | number | undefined) => setRestockThreshold(v)"
      />
      <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
        0（默认）沿用旧行为：槽位不满就补；填 1–99 则仅当「剩余 / 容量 × 100 ≤ 阈值」时才补（仍补满到容量）。例如填 30 表示库存降到 30% 及以下才补，避免每轮巡查都补一次。
      </p>
    </div>

    <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
      <div v-for="[key, label] in SWITCHES" :key="key" class="automation-setting-item">
        <BaseSwitch
          :model-value="modelValue[key] === true"
          :label="label"
          :disabled="disabled"
          @update:model-value="(v: boolean | undefined) => setValue(key, v === true)"
        />
      </div>
    </div>

    <div class="mt-3 rounded-xl border border-gray-200/70 p-3 dark:border-gray-700/60">
      <div class="mb-2 flex flex-wrap items-center gap-2">
        <span class="text-sm text-gray-800 font-semibold dark:text-gray-100">巡查间隔</span>
        <span class="inline-flex items-center rounded-full bg-sky-50 px-2 py-0.5 text-xs text-sky-700 dark:bg-sky-900/25 dark:text-sky-300">
          {{ checkSummary }}
        </span>
      </div>
      <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <BaseInput
          :model-value="modelValue[CHECK_MIN_KEY] ?? checkMin"
          class="w-full"
          label="巡查间隔下限（分钟）"
          type="number"
          min="1"
          max="60"
          step="1"
          :disabled="disabled"
          @update:model-value="(v: string | number | undefined) => setMinutes(CHECK_MIN_KEY, v)"
        />
        <BaseInput
          :model-value="modelValue[CHECK_MAX_KEY] ?? checkMax"
          class="w-full"
          label="巡查间隔上限（分钟）"
          type="number"
          :min="checkMin"
          max="60"
          step="1"
          :disabled="disabled"
          @update:model-value="(v: string | number | undefined) => setMinutes(CHECK_MAX_KEY, v)"
        />
      </div>
      <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
        每轮巡查结束后在「下限 ~ 上限」之间随机取一个整数分钟；上下限相同就是固定间隔。
      </p>
    </div>

    <div class="mt-3 rounded-xl border border-gray-200/70 p-3 dark:border-gray-700/60">
      <div class="mb-2 flex flex-wrap items-center gap-2">
        <span class="text-sm text-gray-800 font-semibold dark:text-gray-100">送花好友名单</span>
        <span class="inline-flex items-center rounded-full bg-rose-50 px-2 py-0.5 text-xs text-rose-700 dark:bg-rose-900/25 dark:text-rose-300">
          已填 {{ decorGiftCount }} / {{ DECOR_GIFT_GIDS_MAX }}
        </span>
      </div>
      <BaseTextarea
        :model-value="decorGiftText"
        class="w-full"
        label="好友 GID（逗号、换行或空格分隔）"
        :rows="4"
        placeholder="例如：1003918116, 1004903392"
        :disabled="disabled"
        @update:model-value="setDecorGiftText"
      />
      <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
        只给这里列出的好友送花，花材是店里现有的大麦 / 满堂红 / 彩蝶迎宾；每日 100 次（三种花共享），同一好友同时最多摆 3 束，装饰花不吃周亲密度额度、没有每周上限。非法值、重复与超过 {{ DECOR_GIFT_GIDS_MAX }} 个的部分后端会丢掉。上面开关不开时填了也不送。
      </p>
    </div>

    <div class="mt-3 rounded-xl border border-gray-200/70 p-3 dark:border-gray-700/60">
      <div class="mb-2 flex flex-wrap items-center gap-2">
        <span class="text-sm text-gray-800 font-semibold dark:text-gray-100">偷学</span>
        <span class="inline-flex items-center rounded-full bg-violet-50 px-2 py-0.5 text-xs text-violet-700 dark:bg-violet-900/25 dark:text-violet-300">
          花学费 / 社交动作，默认全关
        </span>
      </div>
      <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div v-for="[key, label] in STUDY_SWITCHES" :key="key" class="automation-setting-item">
          <BaseSwitch
            :model-value="modelValue[key] === true"
            :label="label"
            :disabled="disabled"
            @update:model-value="(v: boolean | undefined) => setValue(key, v === true)"
          />
        </div>
      </div>
      <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
        「自动派学」会拿已知好友逐个试 GetStudyCandidates，挑同菜系、熟练度空间最大的菜派出；每轮最多试 3 个好友，失败的好友 30 分钟内不再试。召回/交学费只对已在学的记录生效。
      </p>
    </div>

    <div class="mt-3 rounded-xl border border-gray-200/70 p-3 dark:border-gray-700/60">
      <div class="mb-2 flex flex-wrap items-center gap-2">
        <span class="text-sm text-gray-800 font-semibold dark:text-gray-100">自动雇佣</span>
        <span class="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-700 dark:bg-amber-900/25 dark:text-amber-300">
          花美食金币，默认关
        </span>
      </div>
      <BaseSwitch
        :model-value="modelValue[HIRE_SWITCH_KEY] === true"
        label="自动雇佣（每个周期补一次在岗空缺）"
        :disabled="disabled"
        @update:model-value="(v: boolean | undefined) => setValue(HIRE_SWITCH_KEY, v === true)"
      />

      <div class="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div class="automation-setting-item">
          <span class="text-xs text-gray-500 dark:text-gray-400">招什么岗位（至少一个）</span>
          <div class="mt-1 flex flex-wrap gap-1">
            <button
              v-for="role in HIRE_ROLE_OPTIONS"
              :key="role"
              type="button"
              class="btn btn--sm"
              :class="{ 'btn--primary': hireRoles.includes(role) }"
              :aria-pressed="hireRoles.includes(role)"
              :disabled="disabled"
              @click="toggleHireRole(role)"
            >
              {{ HIRE_ROLE_LABELS[role] }}
            </button>
          </div>
        </div>
        <div class="automation-setting-item">
          <span class="text-xs text-gray-500 dark:text-gray-400">雇佣时长</span>
          <div class="mt-1 flex flex-wrap gap-1">
            <button
              v-for="hours in HIRE_HOURS_OPTIONS"
              :key="hours"
              type="button"
              class="btn btn--sm"
              :class="{ 'btn--primary': hireHours === hours }"
              :aria-pressed="hireHours === hours"
              :disabled="disabled"
              @click="setHireHours(hours)"
            >
              {{ hours }} 小时
            </button>
          </div>
        </div>
      </div>

      <div class="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div class="automation-setting-item">
          <span class="text-xs text-gray-500 dark:text-gray-400">单次工资上限（0 = 不限）</span>
          <BaseInput
            class="mt-1"
            type="number"
            :min="0"
            :max="HIRE_LIMIT_MAX"
            :precision="0"
            :step="100"
            :disabled="disabled"
            aria-label="单次工资上限"
            :model-value="modelValue[HIRE_LIMIT_KEY] ?? 0"
            @update:model-value="setHireLimit"
          />
        </div>
        <div class="automation-setting-item">
          <BaseSwitch
            :model-value="modelValue[HIRE_FRIEND_KEY] === true"
            label="允许雇好友"
            :disabled="disabled"
            @update:model-value="(v: boolean | undefined) => setValue(HIRE_FRIEND_KEY, v === true)"
          />
        </div>
      </div>

      <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
        在岗名额有缺时才雇：按所选岗位挑候选，特长增益与岗位对口优先，工资取所选时长档位并受上限与当前金币双重限制，超限的候选直接跳过。好友雇佣（source=2）按 gid 认人、无需员工编号；好友候选岗位未定时按空缺岗位安排。
      </p>
    </div>

    <div class="mt-3 rounded-xl border border-gray-200/70 p-3 dark:border-gray-700/60">
      <div class="mb-2 flex flex-wrap items-center gap-2">
        <span class="text-sm text-gray-800 font-semibold dark:text-gray-100">任务</span>
        <span class="inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-xs text-emerald-700 dark:bg-emerald-900/25 dark:text-emerald-300">
          餐厅场景 · global_scene_id=3
        </span>
      </div>
      <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div v-for="[key, label] in TASK_SWITCHES" :key="key" class="automation-setting-item">
          <BaseSwitch
            :model-value="modelValue[key] !== false"
            :label="label"
            :disabled="disabled"
            @update:model-value="(v: boolean | undefined) => setValue(key, v === true)"
          />
        </div>
      </div>

      <div v-if="taskProgress" class="mt-3 space-y-2">
        <div class="rounded-lg bg-gray-50 p-2.5 dark:bg-gray-800/40">
          <div class="flex items-center justify-between gap-2">
            <span class="min-w-0 truncate text-xs text-gray-600 dark:text-gray-300">
              成长：{{ taskProgress.growth?.taskName || '暂无任务' }}
            </span>
            <span class="shrink-0 text-xs text-gray-500 font-semibold">{{ growthProgress || '—' }}</span>
          </div>
          <div class="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
            <div class="h-full rounded-full bg-emerald-500 transition-all" :style="{ width: `${growthPercent}%` }" />
          </div>
        </div>
        <div class="rounded-lg bg-gray-50 p-2.5 dark:bg-gray-800/40">
          <div class="flex items-center justify-between gap-2">
            <span class="min-w-0 truncate text-xs text-gray-600 dark:text-gray-300">
              每日：{{ taskProgress.daily?.doneToday ? '今日已完成' : '待完成' }}
            </span>
            <span class="shrink-0 text-xs text-gray-500 font-semibold">{{ dailyProgress || '—' }}</span>
          </div>
          <div class="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-gray-200 dark:bg-gray-700">
            <div class="h-full rounded-full bg-emerald-500 transition-all" :style="{ width: `${dailyPercent}%` }" />
          </div>
        </div>
      </div>
      <p v-else class="mt-2 text-xs text-gray-500 dark:text-gray-400">
        账号在线后才能读到任务进度。餐厅成长任务是串行链，一次只暴露一条，领完自动接上下一条。
      </p>

      <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
        餐厅任务走自己的场景（global_scene_id=3）：成长链 500001–500426、每日 3 条 600001–600003。农场主线、牧场任务都不在这里，也不受这两个开关影响。
      </p>
    </div>

    <p class="mt-2 text-xs text-gray-500 dark:text-gray-400">
      除任务外全部默认关闭。订单结算会真实落金币与经验、补货消耗食材、领工资进入账号资产、偷学会花学费并可能曝光好友；执行前先检查快照，未开业或没有对应事项时自动跳过。「每日分享礼包」每天一次，走全局分享服务、不切场景，已分享过会先补上报再领奖。手动触发在餐厅空间的「自动化」分区。
    </p>
  </section>
</template>
