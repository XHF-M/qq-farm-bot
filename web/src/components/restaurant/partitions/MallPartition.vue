<script setup lang="ts">
/**
 * mall 分区（原 RestaurantPanel.vue 里 `<template v-if|v-else-if="activeTab === 'mall'">` 整段搬出）。
 *
 * 纯搬移：模板一字未改，状态与动作全部来自父组件 provide 的 RestaurantPanelContext。
 */
import { inject } from 'vue'
import { RESTAURANT_PANEL_KEY } from '../panel-context'

const {
  busy,
  buyMallProduct,
  mall,
  mallActiveTab,
  mallSlot,
  refreshMall,
  tabLoading,
} = inject(RESTAURANT_PANEL_KEY)!
</script>

<template>
  <div v-if="tabLoading" class="rest-state">
    <span class="rest-state__icon i-carbon-circle-dash is-spinning" aria-hidden="true" />
    <strong>读取餐厅商城…</strong>
  </div>
  <template v-else-if="mall">
    <div class="rest-head">
      <div>
        <h1 class="rest-head__title">商城</h1>
        <p class="rest-head__desc">餐厅礼包商店与限时商店，限购与折扣按服务端实时数据。</p>
      </div>
      <div class="rs-pills">
        <button type="button" class="btn btn--sm" :disabled="busy" @click="refreshMall">刷新商城</button>
      </div>
    </div>

    <div class="rest-seg" role="tablist" aria-label="商城页签">
      <button
        v-for="tab in mall.tabs"
        :key="tab.slotType"
        type="button"
        role="tab"
        :aria-selected="mallActiveTab?.slotType === tab.slotType"
        :class="{ 'is-on': mallActiveTab?.slotType === tab.slotType }"
        @click="mallSlot = tab.slotType"
      >
        {{ tab.name }}（{{ tab.products.length }}）
      </button>
    </div>

    <template v-if="mallActiveTab">
      <p v-if="mallActiveTab.error" class="rest-msg is-error" role="alert">
        <span class="i-carbon-warning-alt" aria-hidden="true" />
        <span>{{ mallActiveTab.error }}</span>
      </p>
      <div v-if="mallActiveTab.products.length" class="rest-mall-grid">
        <section v-for="product in mallActiveTab.products" :key="`${product.slotType}-${product.productId}`" class="rest-mall-card">
          <div class="rest-mall-card__top">
            <strong>{{ product.name }}</strong>
            <span v-if="product.hasDiscount" class="rs-pill is-warn">折后 {{ product.price.count }}</span>
            <span v-else-if="product.isFree" class="rs-pill is-brand">免费</span>
            <span v-else class="rs-pill is-line">{{ product.price.count }} {{ product.price.name || product.price.itemId }}</span>
          </div>
          <div class="rest-mall-card__rewards">
            <span v-for="(reward, idx) in product.rewards" :key="idx" class="rs-pill is-line">
              {{ reward.name || `#${reward.id}` }} ×{{ reward.count }}
            </span>
          </div>
          <div class="rest-mall-card__meta">
            <span>限购 {{ product.restrictionText }}</span>
            <span v-if="!product.canBuy" class="is-warn">{{ product.unavailableReason }}</span>
          </div>
          <button
            type="button"
            class="btn btn--sm btn--primary"
            :disabled="busy || !product.canBuy"
            @click="buyMallProduct(product)"
          >
            {{ product.isFree ? '领取' : (product.canBuy ? '购买' : (product.unavailableReason || '不可购买')) }}
          </button>
        </section>
      </div>
      <p v-else class="rest-empty">这个商店现在没有商品</p>
    </template>
  </template>
  <p v-else class="rest-empty">商城数据还没读到，点刷新重试</p>
</template>
