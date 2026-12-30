<script setup lang="ts">
import { useResizeObserver } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, nextTick, provide, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import MobileBottomNav from '@/components/MobileBottomNav.vue'
import PageHeader from '@/components/PageHeader.vue'
import Sidebar from '@/components/Sidebar.vue'
import { SPACE_TRANSITION_STYLE, spaceTransition } from '@/components/space-transition'
import SpaceTransition from '@/components/SpaceTransition.vue'
import { useAppStore } from '@/stores/app'
import { useStatusStore } from '@/stores/status'

const appStore = useAppStore()
const statusStore = useStatusStore()
const route = useRoute()
const { sidebarOpen, activityDetailOpen } = storeToRefs(appStore)
// 页头固定在滚动区之外；活动详情自带标题栏，打开时隐藏通用页头。
const activityDetail = computed(() => ['activity-center', 'ranch-activity-center'].includes(String(route.name)) && activityDetailOpen.value)
const showPageHeader = computed(() => !route.meta.fullBleed && !activityDetail.value)
const scrolled = ref(false)
const scrollEl = ref<HTMLElement | null>(null)
const pageTabsTarget = ref<HTMLElement | null>(null)
provide('page-tabs-target', pageTabsTarget)

function measureScrollbar() {
  const el = scrollEl.value
  if (!el)
    return
  // 页头右边缘与滚动区对齐：经典滚动条占位时让出它的宽度，悬浮滚动条（手机）为 0。
  el.parentElement?.style.setProperty('--scrollbar-w', `${Math.max(0, el.offsetWidth - el.clientWidth)}px`)
}

function onPageScroll(event: Event) {
  scrolled.value = (event.target as HTMLElement).scrollTop > 2
}

watch(() => route.fullPath, async () => {
  scrolled.value = false
  await nextTick()
  scrollEl.value?.scrollTo({ top: 0 })
  measureScrollbar()
}, { immediate: true })
useResizeObserver(scrollEl, measureScrollbar)

/**
 * 账号「刚上线」时重建当前页面。
 *
 * 场景：扫码 / 换号 / 掉线重连成功后，服务端数据全变了，但页面组件里的数据是挂载时
 * 拉的那一份。原来只能靠用户手动刷新浏览器才看得到新数据 —— 这里在 connected 由
 * false 变 true 的瞬间给 RouterView 换 key，让当前页重新挂载、重跑各自的拉取逻辑。
 * 首屏第一次拿到 status 不触发（那不是「刚上线」，只是状态刚到）。
 */
const onlineEpoch = ref(0)
let lastOnline = false
let statusSeen = false
watch(() => statusStore.status?.connection?.connected === true, (online) => {
  if (!statusSeen) {
    statusSeen = true
    lastOnline = online
    return
  }
  if (online && !lastOnline)
    onlineEpoch.value += 1
  lastOnline = online
}, { immediate: true })

</script>

<template>
  <div
    class="liquid-layout w-screen flex overflow-hidden"
    :data-space-phase="spaceTransition?.phase"
    :style="SPACE_TRANSITION_STYLE"
    :inert="!!spaceTransition"
  >
    <div
      v-if="sidebarOpen"
      class="navigation-overlay fixed inset-0 z-40 lg:hidden"
      @click="appStore.closeSidebar"
    />

    <Sidebar />

    <main class="app-main relative h-full min-h-0 min-w-0 flex flex-1 flex-col overflow-hidden">
      <div class="app-content min-h-0 flex flex-1 flex-col overflow-hidden" :class="{ 'is-scrolled': scrolled }">
        <div v-if="showPageHeader" class="page-header-bar">
          <div class="page-header-content">
            <PageHeader />
            <div ref="pageTabsTarget" class="page-tabs-host" />
          </div>
        </div>
        <div
          ref="scrollEl"
          class="page-scroll custom-scrollbar flex flex-1 flex-col"
          :class="[
            route.meta.fullBleed ? 'overflow-hidden p-0' : 'overflow-y-auto',
            { 'page-scroll--fill': activityDetail },
          ]"
          @scroll.passive="onPageScroll"
        >
          <RouterView v-slot="{ Component, route: currentRoute }">
            <div :key="`${currentRoute.path}#${onlineEpoch}`" class="page-view min-h-0 min-w-0 w-full flex flex-1 flex-col">
              <component :is="Component" />
            </div>
          </RouterView>
        </div>
      </div>
    </main>

    <MobileBottomNav v-if="!route.meta.fullBleed" />
    <SpaceTransition />
  </div>
</template>

<style scoped>
.liquid-layout {
  /* 高度跟随外壳：App.vue 的 .app-shell 已按可视视口定高，这里 100% 才不会被 iOS 地址栏撑出去。 */
  height: 100%;
  min-height: 0;
}

@media (prefers-reduced-motion: no-preference) {
  .page-view {
    animation: page-arrive 160ms ease-out;
  }
}
@keyframes page-arrive {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

.navigation-overlay {
  background: rgba(30, 39, 32, 0.32);
  -webkit-backdrop-filter: blur(3px);
  backdrop-filter: blur(3px);
}

/* 页头和内容共用左右留白，顶栏透出页面原有的渐变背景。 */
.app-content {
  --page-pad: clamp(16px, 2.4vw, 34px);
  --sticky-top: 0px;
}

.page-header-bar {
  position: relative;
  z-index: 20;
  flex-shrink: 0;
  margin-right: var(--scrollbar-w, 0px);
  padding: 16px var(--page-pad) 12px;
  background: transparent;
}

.page-header-content {
  width: 100%;
  max-width: 1580px;
  margin-inline: auto;
}

.page-header-bar:has(.page-tabs) {
  padding-bottom: 0;
}

.page-tabs-host:empty {
  display: none;
}

.page-scroll {
  position: relative;
  z-index: 0;
  min-height: 0;
  padding: 0 var(--page-pad) 28px;
  isolation: isolate;
}

.page-scroll > :deep(*) {
  flex: 0 0 auto;
  width: 100%;
  max-width: 1580px;
  margin-block-start: 16px;
  margin-inline: auto;
}

/* 活动详情隐藏通用页头；普通详情沿用页面滚动，游戏外壳保留内部滚动。 */
.page-scroll--fill > :deep(*) {
  margin-block-start: 0;
  flex: 1 1 auto;
  min-height: 0;
}

.page-scroll--fill :deep(.activity-shell) {
  flex: 1 1 auto;
  min-height: 0;
}

@media (max-width: 1023px) {
  .app-content {
    --page-pad: 12px;
    /* 顶部安全区统一加在内容容器上：桌面/Android inset 为 0 时就是原样，不重复给子块叠加。 */
    padding-top: env(safe-area-inset-top);
  }

  .page-scroll {
    /* 底部导航是悬浮的，留出它的高度，最后一张卡片和按钮不会被挡住。 */
    padding:
      0
      calc(var(--page-pad) + env(safe-area-inset-right))
      calc(104px + env(safe-area-inset-bottom))
      calc(var(--page-pad) + env(safe-area-inset-left));
    scroll-padding-bottom: calc(104px + env(safe-area-inset-bottom));
  }

  .page-scroll:not(.page-scroll--fill) > :deep(*) {
    margin-block-start: 14px;
  }
}

@media (max-width: 480px) {
  .app-content {
    --page-pad: 8px;
  }
}
</style>
