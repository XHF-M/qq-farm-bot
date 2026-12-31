<script setup lang="ts">
/**
 * 自动化页统一保存条（F-59）。
 *
 * 一个页面只留这一个落盘入口：所有开关/输入都只改本地草稿，改动数由
 * `countDraftChanges`（@/utils/automation-draft.mjs）算出后传进来，
 * 写清「有 N 项未保存」，点一次保存把所有改动一起提交。
 */
import { computed } from 'vue'
import BaseButton from '@/components/ui/BaseButton.vue'

const props = withDefaults(defineProps<{
  /** 未保存的改动项数。 */
  count: number
  /** 正在保存。 */
  saving?: boolean
  /** 保存按钮文案。 */
  label?: string
  /** 前面还有阻碍保存的条件（如牧场动物选项没加载完）。 */
  disabled?: boolean
  /** 没有改动时也显示保存条（设置页这种长期可见的保存入口）。 */
  alwaysVisible?: boolean
  /** 是否显示「撤销改动」。 */
  showReset?: boolean
}>(), {
  saving: false,
  label: '保存',
  disabled: false,
  alwaysVisible: false,
  showReset: false,
})

const emit = defineEmits<{
  save: []
  reset: []
}>()

const visible = computed(() => props.alwaysVisible || props.count > 0)
const saveDisabled = computed(() => props.saving || props.disabled)
</script>

<template>
  <div v-if="visible" class="automation-savebar" role="status">
    <p class="automation-savebar__text">
      <template v-if="count > 0">
        有 <b>{{ count }}</b> 项改动未保存
      </template>
      <template v-else>
        所有改动都已保存
      </template>
    </p>
    <div class="automation-savebar__acts">
      <BaseButton v-if="showReset && count > 0" variant="secondary" size="sm" :disabled="saving" @click="emit('reset')">
        撤销改动
      </BaseButton>
      <BaseButton variant="primary" size="sm" :loading="saving" :disabled="saveDisabled" @click="emit('save')">
        {{ label }}
      </BaseButton>
    </div>
  </div>
</template>

<style scoped>
.automation-savebar {
  position: sticky;
  bottom: 12px;
  z-index: 20;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px 16px;
  padding: 12px 18px;
  border: 1px solid color-mix(in srgb, var(--ui-accent) 36%, var(--ui-border));
  border-radius: 12px;
  background: var(--ui-surface-solid);
  box-shadow: var(--ui-shadow-md);
}

.automation-savebar__text {
  margin: 0;
  color: var(--ui-ink);
  font-size: 12.5px;
  line-height: 1.5;
}

.automation-savebar__text b {
  color: var(--ui-accent);
  font-weight: 700;
}

.automation-savebar__acts {
  display: flex;
  align-items: center;
  gap: 8px;
}
</style>
