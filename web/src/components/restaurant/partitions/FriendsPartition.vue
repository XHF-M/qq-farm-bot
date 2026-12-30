<script setup lang="ts">
/**
 * friends 分区（原 RestaurantPanel.vue 里 `<template v-if|v-else-if="activeTab === 'friends'">` 整段搬出）。
 *
 * 纯搬移：模板一字未改，状态与动作全部来自父组件 provide 的 RestaurantPanelContext。
 */
import { computed, inject } from 'vue'
import { RESTAURANT_PANEL_KEY } from '../panel-context'

const {
  busy,
  friends,
  friendsCachedAt,
  friendsError,
  friendsLoading,
  friendsWithStore,
  friendsWithoutStore,
  initialOf,
  loadFriends,
  overview: overviewSource,
  studyAt,
  timeText,
  visitFriendRestaurant,
} = inject(RESTAURANT_PANEL_KEY)!

/**
 * 父组件只在 `overview` 有值时才渲染本分区（`<main v-else-if="overview">`），
 * 所以这里按非空断言收窄类型：模板仍在原位置按 `overview.xxx` 读取，一字未改。
 */
const overview = computed(() => overviewSource.value!)
</script>

<template>
  <div class="rest-head">
    <div>
      <h1 class="rest-head__title">好友</h1>
      <p class="rest-head__desc">只列已开店的餐厅。在架菜品、学徒与装修分来自对方快照；可学菜与学费在「偷学」页确认。</p>
    </div>
    <div class="rs-pills">
      <span class="rs-pill is-line">{{ friends.length }} 位好友已同步</span>
      <button type="button" class="btn btn--sm" :disabled="busy || friendsLoading" @click="loadFriends(true)">
        {{ friendsLoading ? '同步中…' : '同步好友' }}
      </button>
    </div>
  </div>

  <div v-if="friendsLoading && !friends.length" class="rest-state">
    <span class="rest-state__icon i-carbon-circle-dash is-spinning" aria-hidden="true" />
    <strong>读取好友餐厅…</strong>
  </div>
  <template v-else>
    <p v-if="friendsError" class="rest-msg is-error" role="alert">
      <span class="i-carbon-warning-alt" aria-hidden="true" />
      <span>{{ friendsError }}</span>
    </p>

    <div v-if="friendsWithStore.length" class="rest-friend-grid">
      <section v-for="friend in friendsWithStore" :key="friend.gid" class="rest-friend">
        <div class="rest-friend__top">
          <span class="rest-slot__tile rest-slot__tile--sm" aria-hidden="true">{{ initialOf(friend.restaurant?.name || friend.name, '友') }}</span>
          <div class="rest-friend__id">
            <strong>{{ friend.restaurant?.name || friend.name }}</strong>
            <span class="rest-friend__store">
              Lv.{{ friend.restaurant?.level || '?' }} · {{ friend.restaurant?.cuisineName || '未定菜系' }} · {{ friend.name || friend.gid }}
            </span>
          </div>
        </div>
        <div class="rs-pills">
          <span v-if="friend.source === 'scene3'" class="rs-pill is-line">系统好友</span>
          <span class="rs-pill is-brand">在架 {{ friend.restaurant?.dishCount || 0 }}/{{ friend.restaurant?.totalSlots || 0 }}</span>
          <span
            v-if="overview?.profile?.cuisineName && friend.restaurant?.cuisineName"
            class="rs-pill"
            :class="friend.restaurant?.cuisineName === overview.profile.cuisineName ? 'is-brand' : 'is-warn'"
          >
            {{ friend.restaurant?.cuisineName === overview.profile.cuisineName ? '同菜系' : '跨菜系' }}
          </span>
          <span v-if="(friend.restaurant?.learnerCount || 0) > 0" class="rs-pill is-warn">学徒 {{ friend.restaurant?.learnerCount }}</span>
          <span v-if="(friend.restaurant?.trashCount || 0) > 0" class="rs-pill is-danger">垃圾 {{ friend.restaurant?.trashCount }}</span>
        </div>
        <div class="rest-friend__acts">
          <span class="rest-friend__gain">装修 {{ friend.restaurant?.buildScore || 0 }}</span>
          <button type="button" class="btn btn--sm" :disabled="busy" @click="visitFriendRestaurant(friend)">进好友餐厅</button>
          <button type="button" class="btn btn--sm" :disabled="busy" @click="studyAt(friend)">去偷学</button>
        </div>
      </section>
    </div>
    <p v-else class="rest-empty">好友里还没有人开餐厅</p>

    <section class="rest-panel">
      <div class="rest-panel__head">
        <div>
          <h2>同步与冷却</h2>
          <p class="rest-panel__sub">
            上次同步 {{ friendsCachedAt ? timeText(friendsCachedAt) : '--' }} · 缓存来自 Worker，同步好友才会打协议
          </p>
        </div>
        <span class="rs-pill is-line">已开店 {{ friendsWithStore.length }} / 共 {{ friends.length }}</span>
      </div>
      <div v-if="friendsWithoutStore.length" class="chip-row">
        <span
          v-for="friend in friendsWithoutStore"
          :key="friend.gid"
          class="rs-pill is-line"
          :title="friend.unavailableReason || '对方还没开餐厅'"
        >
          {{ friend.name || friend.gid }} · 未开店
        </span>
      </div>
      <p v-else class="rest-empty">所有好友都已开店</p>
    </section>
  </template>
</template>
