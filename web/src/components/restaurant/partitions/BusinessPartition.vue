<script setup lang="ts">
/**
 * business 分区（原 RestaurantPanel.vue 里 `<template v-if|v-else-if="activeTab === 'business'">` 整段搬出）。
 *
 * 纯搬移：模板一字未改，状态与动作全部来自父组件 provide 的 RestaurantPanelContext。
 */
import { computed, inject } from 'vue'
import { RESTAURANT_PANEL_KEY } from '../panel-context'

const {
  AUTO_REFRESH_MS,
  assetOk,
  busy,
  claimableWage,
  closeReplaceDish,
  confirmRestockAll,
  dishSlots,
  durText,
  initialOf,
  isOnline,
  isOrderReady,
  lastRefreshText,
  loading,
  openReplaceDish,
  orderCountdown,
  overview: overviewSource,
  patrolCountdown,
  pendingAction,
  readyOrders,
  refreshOverviewSilently,
  replaceBusyDishId,
  replaceCandidates,
  replaceError,
  replaceLoading,
  replaceSlot,
  restockSlotCount,
  runAction,
  silentRefreshing,
  slotCapacity,
  slotIconUrl,
  slotIsEmpty,
  slotNeedsRestock,
  slotOrderLabel,
  slotPercent,
  slotRemaining,
  slotSellText,
  slotState,
  sortedOrders,
  submitReplaceDish,
  todoCount,
  markAssetBroken,
} = inject(RESTAURANT_PANEL_KEY)!

/** 父组件在 `<main v-else-if="overview">` 下才渲染本分区，按非空收窄（模板未改）。 */
const overview = computed(() => overviewSource.value!)
</script>

<template>
  <div class="rest-head">
    <div>
      <h1 class="rest-head__title">营业</h1>
      <p class="rest-head__desc">会过期的先拿，能变现的顺手拿，要花成本的放最后。每个按钮旁边写着代价。</p>
    </div>
    <div class="rs-pills">
      <span v-if="todoCount" class="rs-pill is-accent">{{ todoCount }} 条待办</span>
      <span class="rs-pill is-line">
        {{ isOnline ? `每 ${AUTO_REFRESH_MS / 1000} 秒自动刷新` : '账号未登录，不自动刷新' }}
      </span>
      <span v-if="lastRefreshText" class="rs-pill is-line">{{ lastRefreshText }} 更新</span>
      <button
        type="button"
        class="btn btn--ghost btn--sm"
        :disabled="busy || silentRefreshing || loading"
        @click="refreshOverviewSilently"
      >
        {{ silentRefreshing ? '刷新中…' : '刷新' }}
      </button>
    </div>
  </div>

  <!-- 待办：按收益是否作废排序 -->
  <section class="rest-panel">
    <div class="rest-panel__head">
      <div>
        <h2>待办</h2>
        <p class="rest-panel__sub">按收益是否会作废排序，每条写着代价或收益</p>
      </div>
    </div>

    <div class="rest-todo-group">
      <div class="rest-todo-group__label"><span class="rs-dot is-accent" />会过期</div>
      <div v-if="readyOrders.length" class="rest-todo is-hot">
        <div>
          <strong>结算 {{ readyOrders.length }} 单到点订单</strong>
          <div class="rest-todo__meta">
            <span class="rest-todo__gain">金币与经验到账，仅在结算时入账</span>
            <span>不结算，收益会一直挂在订单上</span>
          </div>
        </div>
        <div class="rest-todo__acts">
          <button
            type="button"
            class="btn btn--primary"
            :disabled="busy"
            @click="runAction('/api/restaurant/orders/process', {}, '订单已结算')"
          >
            {{ pendingAction.endsWith('/orders/process') ? '结算中…' : '结算' }}
          </button>
        </div>
      </div>
      <p v-else class="rest-empty">没有到点的订单，下一次巡查 {{ patrolCountdown }} 后</p>
    </div>

    <div class="rest-todo-group">
      <div class="rest-todo-group__label"><span class="rs-dot" />可立即变现</div>
      <div v-if="overview.offlineSettlement && !overview.offlineSettlement.claimed" class="rest-todo is-hot">
        <div>
          <strong>领离线收益</strong>
          <div class="rest-todo__meta">
            <span class="rest-todo__gain">+{{ overview.offlineSettlement.coin }} 金币</span>
            <span>
              {{ overview.offlineSettlement.customerCount || 0 }} 位顾客
              <template v-if="overview.offlineSettlement.durationMs"> · 离线 {{ durText(Number(overview.offlineSettlement.durationMs)) }}</template>
            </span>
          </div>
        </div>
        <div class="rest-todo__acts">
          <button
            type="button"
            class="btn"
            :disabled="busy"
            @click="runAction('/api/restaurant/offline/claim', {}, '离线收益已入账')"
          >
            {{ pendingAction.endsWith('/offline/claim') ? '领取中…' : '领取' }}
          </button>
        </div>
      </div>
      <div v-if="(overview.social?.trashes?.length || 0) > 0" class="rest-todo">
        <div>
          <strong>清 {{ overview.social?.trashes?.length }} 处垃圾</strong>
          <div class="rest-todo__meta">
            <span class="rest-todo__gain">清一次拿奖励</span>
            <span>垃圾堆着会拖慢翻台</span>
          </div>
        </div>
        <div class="rest-todo__acts">
          <button
            type="button"
            class="btn"
            :disabled="busy"
            @click="runAction('/api/restaurant/trash/clean', {}, '清理完成')"
          >
            {{ pendingAction.endsWith('/trash/clean') ? '清理中…' : '清理' }}
          </button>
        </div>
      </div>
      <div v-if="claimableWage > 0" class="rest-todo is-hot">
        <div>
          <strong>领 {{ overview.staffOverview?.employedCount || overview.staffs?.length }} 位雇员的工资</strong>
          <div class="rest-todo__meta">
            <span class="rest-todo__gain">+{{ claimableWage }} 金币</span>
            <span>一次领完在岗工资，未领时不能调岗</span>
          </div>
        </div>
        <div class="rest-todo__acts">
          <button
            type="button"
            class="btn"
            :disabled="busy"
            @click="runAction('/api/restaurant/wage/claim', {}, '工资已领取')"
          >
            {{ pendingAction.endsWith('/wage/claim') ? '领取中…' : '领取' }}
          </button>
        </div>
      </div>
      <p v-if="!(overview.offlineSettlement && !overview.offlineSettlement.claimed) && !(overview.social?.trashes?.length) && claimableWage <= 0" class="rest-empty">
        没有可立即变现的收益<template v-if="(overview.staffs?.length || 0) > 0">（{{ overview.staffs.length }} 位雇员在岗，暂无待领工资）</template>
      </p>
    </div>

    <div class="rest-todo-group">
      <div class="rest-todo-group__label"><span class="rs-dot is-warn" />要花成本</div>
      <div v-if="restockSlotCount > 0" class="rest-todo is-cost">
        <div>
          <strong>补满 {{ restockSlotCount }} 个槽位</strong>
          <div class="rest-todo__meta">
            <span class="rest-todo__cost">会消耗食材</span>
            <span>食材不足会整条失败，不会补一半</span>
          </div>
        </div>
        <div class="rest-todo__acts">
          <button
            type="button"
            class="btn"
            :disabled="busy"
            @click="confirmRestockAll = true"
          >
            补满
          </button>
        </div>
      </div>
      <p v-else class="rest-empty">所有已上架槽位库存都是满的</p>
    </div>
  </section>

  <!-- 补货：表格，未解锁的行按钮禁用 -->
  <section class="rest-panel">
    <div class="rest-panel__head">
      <div>
        <h2>补货</h2>
        <p class="rest-panel__sub">只有已解锁、已上架且剩余少于容量的槽位能补</p>
      </div>
      <button
        type="button"
        class="btn btn--sm"
        :disabled="busy || restockSlotCount === 0"
        @click="confirmRestockAll = true"
      >
        全部补满
      </button>
    </div>
    <div v-if="dishSlots.length" class="rest-table-wrap">
      <table class="rest-table">
        <thead>
          <tr>
            <th>槽位</th>
            <th>菜品</th>
            <th class="is-num">剩余 / 容量</th>
            <th class="rest-table__bar-col">库存</th>
            <th class="is-num">售价</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="slot in dishSlots" :key="`biz-${slot.slotType}-${slot.slotId}`">
            <td>{{ slotOrderLabel(slot) }}</td>
            <td>
              <div class="rest-table__name">
                <span class="rest-slot__tile rest-slot__tile--sm" :class="{ 'is-muted': slot.unlocked === false || slotState(slot) === 'out' }">
                  <img
                    v-if="slot.unlocked !== false && assetOk(slotIconUrl(slot))"
                    :src="slotIconUrl(slot)"
                    alt=""
                    @error="markAssetBroken(slotIconUrl(slot))"
                  >
                  <template v-else>{{ slot.unlocked === false ? '锁' : initialOf(slot.name, '菜') }}</template>
                </span>
                <span>
                  <strong>{{ slot.unlocked === false ? '未解锁' : (slot.name || '空槽位') }}</strong>
                  <span class="rest-table__sub">
                    <template v-if="slot.unlocked === false">槽位 Lv.{{ slot.unlockLevel ?? '?' }} 解锁</template>
                    <template v-else>
                      <template v-if="slot.dishUnlockLevel">菜品 Lv.{{ slot.dishUnlockLevel }}<template v-if="slot.cookTimeMs || slot.name"> · </template></template>{{ slot.cookTimeMs ? `单份 ${durText(slot.cookTimeMs)}` : '已上架' }}
                    </template>
                  </span>
                </span>
              </div>
            </td>
            <td class="is-num">
              {{ slot.unlocked === false ? '—' : `${slotRemaining(slot)} / ${slotCapacity(slot) || '—'}` }}
            </td>
            <td>
              <div class="rs-bar rs-bar--thin" :class="{ 'is-warn': slotState(slot) === 'warn' }">
                <i :style="{ width: `${slotPercent(slot)}%` }" />
              </div>
            </td>
            <td class="is-num">{{ slot.unlocked === false || !slotSellText(slot) ? '—' : slotSellText(slot).replace('售 ', '¥') }}</td>
            <td>
              <div class="rest-slot-acts">
                <button
                  v-if="slot.unlocked !== false"
                  type="button"
                  class="btn btn--sm"
                  :disabled="busy || slotIsEmpty(slot)"
                  @click="runAction('/api/restaurant/dish/restock', { slot: slot.slotId }, '补货完成')"
                >
                  补货
                </button>
                <button v-else type="button" class="btn btn--sm" disabled>补货</button>
                <button
                  v-if="slot.unlocked !== false"
                  type="button"
                  class="btn btn--sm"
                  :disabled="busy || replaceLoading"
                  @click="openReplaceDish(slot)"
                >
                  {{ slotIsEmpty(slot) ? '上架' : '替换' }}
                </button>
                <button v-else type="button" class="btn btn--sm" disabled>上架</button>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else class="rest-empty">
      还没有上架任何菜品
    </p>
  </section>

  <!-- 在座与到点：表格，剩时用等宽数字 -->
  <section class="rest-panel">
    <div class="rest-panel__head">
      <div>
        <h2>在座与到点</h2>
        <p class="rest-panel__sub">到点的订单排最前；结算在待办里一次入账</p>
      </div>
      <span v-if="readyOrders.length" class="rs-pill is-accent">{{ readyOrders.length }} 单可结算</span>
      <span v-else class="rs-pill is-line">{{ overview.openOrders?.length || 0 }} 在座</span>
      <button
        type="button"
        class="btn btn--sm btn--primary"
        :disabled="busy"
        @click="runAction('/api/restaurant/orders/place', {}, '已招待顾客')"
      >
        {{ pendingAction === '/api/restaurant/orders/place' ? '招待中…' : '招待顾客' }}
      </button>
    </div>
    <div v-if="sortedOrders.length" class="rest-table-wrap">
      <table class="rest-table">
        <thead>
          <tr>
            <th>桌号</th>
            <th>主餐</th>
            <th>配餐</th>
            <th class="is-num">倒计时</th>
            <th>状态</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="order in sortedOrders" :key="`biz-order-${order.orderId}`">
            <td>{{ order.placeId ? `${order.placeId} 号桌` : `订单 ${order.orderId}` }}</td>
            <td>{{ order.mainDishName || '—' }}</td>
            <td>{{ order.sideDishName && order.sideDishId !== '0' ? order.sideDishName : '—' }}</td>
            <td class="is-num" :class="{ 'is-hot': isOrderReady(order) }">
              {{ isOrderReady(order) ? '00:00' : orderCountdown(order) }}
            </td>
            <td>
              <span class="rs-pill" :class="isOrderReady(order) ? 'is-accent' : ''">
                {{ isOrderReady(order) ? '到点' : '用餐中' }}
              </span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else class="rest-empty">
      当前没有在座订单
    </p>
  </section>

  <!-- 补货确认弹窗 -->
  <Teleport to="body">
    <div v-if="confirmRestockAll" class="rest-modal" @click.self="confirmRestockAll = false">
      <div class="rest-modal__panel" role="dialog" aria-label="补满槽位">
        <div class="rest-modal__head">
          <h3>补满 {{ restockSlotCount }} 个槽位</h3>
          <button type="button" class="rest-modal__close" aria-label="关闭" @click="confirmRestockAll = false">×</button>
        </div>
        <div class="rest-modal__body">
          <div v-for="slot in dishSlots.filter(slotNeedsRestock)" :key="`cf-${slot.slotId}`" class="rest-modal__row">
            <span>{{ slot.name || slot.slotId }}</span>
            <b>{{ slotRemaining(slot) }} → {{ slotCapacity(slot) || '?' }} 份（耗 {{ Math.max(0, slotCapacity(slot) - slotRemaining(slot)) }}）</b>
          </div>
          <p class="rest-modal__note">会消耗食材；食材不足时整条失败，不会补一半。</p>
        </div>
        <div class="rest-modal__foot">
          <button type="button" class="btn" @click="confirmRestockAll = false">取消</button>
          <button
            type="button"
            class="btn btn--primary"
            :disabled="busy"
            @click="confirmRestockAll = false; runAction('/api/restaurant/dish/restock', { all: true }, '全部补货完成')"
          >
            确认补满
          </button>
        </div>
      </div>
    </div>
  </Teleport>

  <!-- 上架 / 替换菜品弹窗 -->
  <Teleport to="body">
    <div v-if="replaceSlot" class="rest-modal" @click.self="closeReplaceDish">
      <div class="rest-modal__panel" role="dialog" :aria-label="slotIsEmpty(replaceSlot) ? '上架菜品' : '替换菜品'">
        <div class="rest-modal__head">
          <h3>
            {{ slotIsEmpty(replaceSlot) ? '上架菜品' : `替换「${replaceSlot.name || replaceSlot.dishId}」` }} · {{ slotOrderLabel(replaceSlot) }}
          </h3>
          <button type="button" class="rest-modal__close" aria-label="关闭" @click="closeReplaceDish">×</button>
        </div>
        <div class="rest-modal__body">
          <p v-if="replaceError" class="rest-msg is-error" role="alert">
            {{ replaceError }}
          </p>
          <p v-if="replaceLoading" class="rest-empty">
            正在读取菜谱…
          </p>
          <div v-else-if="replaceCandidates.length" class="replace-list">
            <button
              v-for="dish in replaceCandidates"
              :key="`rp-${dish.dishId}`"
              type="button"
              class="replace-item"
              :class="{ 'is-current': dish.isCurrentCuisine }"
              :disabled="busy || !!replaceBusyDishId"
              @click="submitReplaceDish(dish)"
            >
              <span class="replace-item__main">
                <strong>{{ dish.name }}</strong>
                <span class="replace-item__hint">
                  Lv.{{ dish.unlockLevel || 1 }} · {{ dish.cuisineName || dish.cuisineId }}{{ dish.isCurrentCuisine ? ' · 当前菜系' : '' }} · 熟练度 {{ dish.proficiency }}/{{ dish.proficiencyCap }}
                </span>
              </span>
              <span class="replace-item__act">
                {{ replaceBusyDishId === dish.dishId ? '提交中…' : (slotIsEmpty(replaceSlot) ? '上架' : '替换') }}
              </span>
            </button>
          </div>
          <p v-else class="rest-empty">
            没有可上架的同类型已学会菜品（已上架的菜不会重复列出）。
          </p>
          <p class="rest-modal__note">
            只会列出与当前槽位同类型（{{ Number(replaceSlot.slotType) === 1 ? '主餐' : '配餐' }}）且已学会的菜；上架后库存按服务端初始份数重置。
          </p>
        </div>
        <div class="rest-modal__foot">
          <button type="button" class="btn" :disabled="!!replaceBusyDishId" @click="closeReplaceDish">关闭</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
