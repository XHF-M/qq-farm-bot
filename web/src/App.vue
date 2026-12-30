<script setup lang="ts">
import { NConfigProvider } from 'naive-ui/es/config-provider'
import { NDialogProvider } from 'naive-ui/es/dialog'
import { NGlobalStyle } from 'naive-ui/es/global-style'
import { dateZhCN, zhCN } from 'naive-ui/es/locales'
import { NMessageProvider } from 'naive-ui/es/message'
import { NNotificationProvider } from 'naive-ui/es/notification'
import { darkTheme } from 'naive-ui/es/themes'
import { storeToRefs } from 'pinia'
import { computed, onBeforeUnmount, onMounted, watch } from 'vue'
import { RouterView } from 'vue-router'
import PanelStatusBanner from '@/components/PanelStatusBanner.vue'
import ToastContainer from '@/components/ToastContainer.vue'
import { useAppStore } from '@/stores/app'
import { useAppUpdateStore } from '@/stores/app-update'
import { useStatusStore } from '@/stores/status'
import { createNaiveThemeOverrides } from '@/ui/naive-theme'
import { watchViewport } from '@/utils/visual-viewport'

const { isDark } = storeToRefs(useAppStore())
const appUpdateStore = useAppUpdateStore()
const statusStore = useStatusStore()
const { realtimeReconnecting, realtimeReconnectCount, serverWebBuildId } = storeToRefs(statusStore)
const themeOverrides = computed(() => createNaiveThemeOverrides(isDark.value))

watch([realtimeReconnecting, realtimeReconnectCount], ([reconnecting, count]) => {
  appUpdateStore.syncSocketState(reconnecting, count)
}, { immediate: true })

watch(serverWebBuildId, (buildId) => {
  if (buildId)
    appUpdateStore.observeBuildId(buildId)
}, { immediate: true })

/** 可视视口监听（iOS 地址栏/键盘收放时改 --vvh 等变量）；卸载时取消。 */
let stopViewportWatch: (() => void) | null = null

onMounted(() => {
  stopViewportWatch = watchViewport()
  appUpdateStore.startMonitoring()
})

onBeforeUnmount(() => {
  stopViewportWatch?.()
  stopViewportWatch = null
  appUpdateStore.stopMonitoring()
})
</script>

<template>
  <NConfigProvider
    :theme="isDark ? darkTheme : null"
    :theme-overrides="themeOverrides"
    :locale="zhCN"
    :date-locale="dateZhCN"
  >
    <NGlobalStyle />
    <NMessageProvider placement="top-right" :max="4" keep-alive-on-hover>
      <NDialogProvider>
        <NNotificationProvider placement="top-right" :max="4">
          <div class="app-shell">
            <RouterView />
            <PanelStatusBanner />
            <ToastContainer />
          </div>
        </NNotificationProvider>
      </NDialogProvider>
    </NMessageProvider>
  </NConfigProvider>
</template>

<style scoped>
/*
 * 外壳高度用可视视口，不用 100vh：
 *   - 100vh 在 iOS Safari 上是布局视口高度（地址栏收起时比可见区域高），
 *     整页会被撑出屏幕、可以上下拖。
 *   - 100dvh 能跟上地址栏收放（Safari 15.4+），但弹出输入法时不变；
 *     --vvh 由 utils/visual-viewport.ts 按 visualViewport.height 写入，含键盘。
 * 三层回退：旧浏览器 100vh → d.ts 支持 dvh → JS 跑起来后的 --vvh。
 * position: fixed 让外壳钉在视口里，页面不再由文档滚动（滚动全在内部容器）。
 */
.app-shell {
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100vh;
  height: 100dvh;
  height: var(--vvh, 100dvh);
  overflow: hidden;
}
</style>
