<script setup lang="ts">
/**
 * 空间切换器：农场 / 牧场 / 餐厅 三个并列空间之间跳转。
 *
 * 三个空间是服务端的三份全局场景（1 / 2 / 3），菜单各自独立，所以这里不是「开关」
 * 而是三选一 —— 用下拉列出没去过的另外两个，当前空间打钩。
 */
import type { GameSpace } from '@/components/space-transition'
import type { GameSpaceKey } from '@/router/menu'
import { NDropdown } from 'naive-ui/es/dropdown'
import { storeToRefs } from 'pinia'
import { computed, nextTick, h, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { SPACE_ENTER_MS, SPACE_LEAVE_MS, spaceTransition } from '@/components/space-transition'
import { SPACE_LABELS, SPACE_ORDER, resolveSpace, spaceDestination } from '@/router/menu'
import { useAccountStore } from '@/stores/account'
import { useAppStore } from '@/stores/app'
import { useRanchStore } from '@/stores/ranch'

// 给目标页一次短暂的读取机会，较慢的请求继续使用页面自身的加载状态。
const MIN_HOLD_MS = 320
const MAX_HOLD_MS = 1200

const SPACE_ICONS: Record<GameSpaceKey, string> = {
  farm: 'i-fa-solid-seedling',
  ranch: 'i-fa-solid-paw',
  restaurant: 'i-carbon-restaurant',
}

const route = useRoute()
const router = useRouter()
const app = useAppStore()
const ranch = useRanchStore()
const { currentAccountId } = storeToRefs(useAccountStore())
const currentSpace = computed<GameSpaceKey>(() => resolveSpace(route.meta))
const currentLabel = computed(() => SPACE_LABELS[currentSpace.value])
const options = computed(() => SPACE_ORDER.map(key => ({
  key,
  label: SPACE_LABELS[key],
  disabled: key === currentSpace.value,
  icon: () => h('span', { class: `${SPACE_ICONS[key]} text-base`, 'aria-hidden': 'true' }),
})))

const sleep = (ms: number) => new Promise<void>(resolve => window.setTimeout(resolve, ms))
const frame = () => new Promise<void>(resolve => window.requestAnimationFrame(() => resolve()))

function waitUntil(ready: () => boolean, timeout: number) {
  return new Promise<void>((resolve) => {
    if (ready())
      return resolve()
    const timer = window.setTimeout(done, timeout)
    const stop = watch(ready, ok => ok && done())
    function done() {
      window.clearTimeout(timer)
      stop()
      resolve()
    }
  })
}

/** 牧场页等待读取结果；农场页的数据由实时推送补齐，渲染两帧即可；餐厅自己带加载态。 */
async function waitForDestination(target: GameSpace) {
  if (target === 'ranch') {
    await waitUntil(() => !ranch.loading && !ranch.busy && (!!ranch.state || !!ranch.error || !currentAccountId.value), MAX_HOLD_MS)
    return
  }
  await frame()
  await frame()
}

async function switchSpace(target: GameSpaceKey) {
  if (app.spaceSwitching || ranch.busy || target === currentSpace.value)
    return
  const destination = spaceDestination(route.name, target)
  app.spaceSwitching = true
  try {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      await router.push(destination)
      await nextTick()
    }
    else {
      spaceTransition.value = { target, phase: 'leave' }
      await sleep(SPACE_LEAVE_MS)
      spaceTransition.value = { target, phase: 'hold' }
      const holdStart = performance.now()
      // 路由失败时照常恢复显示，页面停在原处。
      await router.push(destination).catch(() => undefined)
      await nextTick()
      await waitForDestination(target)
      await sleep(Math.max(0, MIN_HOLD_MS - (performance.now() - holdStart)))
      spaceTransition.value = { target, phase: 'enter' }
      await sleep(SPACE_ENTER_MS)
    }
  }
  finally {
    spaceTransition.value = null
    app.spaceSwitching = false
  }
  await nextTick()
  document.querySelector<HTMLElement>('.page-heading__title')?.focus({ preventScroll: true })
}

function onSelect(key: string) {
  void switchSpace(key as GameSpaceKey)
}
</script>

<template>
  <NDropdown trigger="click" :options="options" :disabled="app.spaceSwitching || ranch.busy" @select="onSelect">
    <button
      type="button"
      class="game-space-switch"
      :disabled="app.spaceSwitching || ranch.busy"
      :title="`当前空间：${currentLabel}，点击切换`"
      :aria-label="`当前空间：${currentLabel}，点击切换空间`"
    >
      <span class="game-space-switch__icon text-base" :class="SPACE_ICONS[currentSpace]" aria-hidden="true" />
      <span class="game-space-switch__label">{{ currentLabel }}</span>
      <span class="game-space-switch__caret i-carbon-chevron-down" aria-hidden="true" />
    </button>
  </NDropdown>
</template>

<style scoped>
.game-space-switch {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 10px;
  border: 1px solid var(--ui-border, rgba(120, 130, 120, 0.22));
  border-radius: 10px;
  background: var(--ui-surface, transparent);
  color: var(--ui-ink);
  font-size: 13px;
  font-weight: var(--fw-500);
  cursor: pointer;
  transition: background-color 0.16s ease, border-color 0.16s ease;
}

.game-space-switch:hover:not(:disabled) {
  background: var(--ui-primary-soft);
  border-color: var(--ui-primary);
}

.game-space-switch:disabled {
  cursor: progress;
  opacity: 0.6;
}

.game-space-switch__icon {
  color: var(--ui-primary);
}

.game-space-switch__caret {
  color: var(--ui-muted);
  font-size: 14px;
}

@media (max-width: 720px) {
  .game-space-switch__label {
    display: none;
  }
}
</style>
