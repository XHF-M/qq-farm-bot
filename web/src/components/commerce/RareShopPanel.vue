<script setup lang="ts">
import type { MallGoodsDto, RareShopSlotDto } from '@/stores/commerce'
import { storeToRefs } from 'pinia'
import { computed, onMounted, ref, watch } from 'vue'
import CommerceItemImage from '@/components/commerce/CommerceItemImage.vue'
import CommerceShopBar from '@/components/commerce/CommerceShopBar.vue'
import PurchaseDialog from '@/components/commerce/PurchaseDialog.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useAccountStore } from '@/stores/account'
import { useCommerceStore } from '@/stores/commerce'
import { useToastStore } from '@/stores/toast'

const accountStore = useAccountStore()
const commerceStore = useCommerceStore()
const toast = useToastStore()
const { currentAccountId } = storeToRefs(accountStore)
const { rare, rareLoading, rareRefreshing, rarePurchasingIndex, error, notice } = storeToRefs(commerceStore)

const selected = ref<RareShopSlotDto | null>(null)
const dialogOpen = ref(false)

const slots = computed<RareShopSlotDto[]>(() => rare.value?.goods || [])
const currencies = computed(() => (rare.value?.currencies || []).map(currency => ({
  id: currency.id,
  name: currency.name,
  image: currency.image,
  amount: currency.balanceKnown ? currency.count : null,
})))
const refreshLabel = computed(() => {
  const timestamp = Number(rare.value?.nextRefreshTime) || 0
  if (timestamp <= 0)
    return '货架轮换时间未知'
  return new Date(timestamp).toLocaleString('zh-CN', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }) + ' 轮换'
})
// 服务端常不下发 ad_remaining（protobuf 默认 0），不能用它判断次数是否用完。
// ad_unit_id > 0 才说明账号开放了广告刷新；具体次数交给服务端在点击时判定并回错误。
const adSupported = computed(() => rare.value?.adSupported === true)

/** 把一格稀有货架映射成 PurchaseDialog 需要的 MallGoodsDto 形状，复用数量/余额确认弹窗。 */
const dialogGoods = computed<MallGoodsDto | null>(() => {
  const slot = selected.value
  if (!slot)
    return null
  return {
    id: slot.index,
    name: slot.reward.name,
    type: 0,
    rewards: [{ ...slot.reward, count: 1 }],
    price: { ...slot.price },
    originalPrice: null,
    isFree: false,
    limit: { type: 1, bought: slot.boughtCount, max: slot.totalLimit, remaining: slot.remaining },
    isLimited: true,
    discountText: slot.discountText,
    isDiscounted: slot.isDiscounted,
    discountEndTime: 0,
    available: slot.available,
    purchasable: slot.available && slot.affordable === true,
    purchaseStatus: slot.available ? 'available' : slot.status === 'soldout' ? 'sold_out' : 'unavailable',
  }
})

function statusText(slot: RareShopSlotDto): string {
  if (slot.remaining <= 0)
    return '已售罄'
  if (slot.status === 'insufficient')
    return '余额不足'
  if (slot.status !== 'available')
    return '暂不可购买'
  if (slot.affordable === null)
    return '余额未确认'
  return '购买'
}

function canBuy(slot: RareShopSlotDto): boolean {
  return slot.available && slot.affordable === true && slot.remaining > 0 && rarePurchasingIndex.value === null
}

function choose(slot: RareShopSlotDto) {
  if (!canBuy(slot))
    return
  selected.value = slot
  dialogOpen.value = true
}

function closeDialog() {
  if (rarePurchasingIndex.value !== null)
    return
  dialogOpen.value = false
  selected.value = null
}

async function confirmPurchase(count: number) {
  const slot = selected.value
  const accountId = String(currentAccountId.value || '')
  if (!slot || !accountId)
    return
  const succeeded = await commerceStore.purchaseRare(accountId, slot, count)
  if (succeeded) {
    toast.success(`购买成功：${slot.reward.name} x${count}`)
    dialogOpen.value = false
    selected.value = null
  }
  else {
    toast.error(error.value || `购买失败：${slot.reward.name}`)
  }
}

async function refreshByAd() {
  const accountId = String(currentAccountId.value || '')
  if (!accountId || rareRefreshing.value)
    return
  const succeeded = await commerceStore.refreshRare(accountId)
  if (succeeded)
    toast.success('稀有货架已刷新')
  else
    toast.error(error.value || '看广告刷新失败')
}

function load() {
  commerceStore.fetchRare(String(currentAccountId.value || ''))
}

watch(currentAccountId, () => {
  dialogOpen.value = false
  selected.value = null
  load()
})
onMounted(load)
</script>

<template>
  <div class="rare-shop">
    <CommerceShopBar
      :status="refreshLabel"
      status-tone="muted"
      status-icon="i-carbon-time"
      :currencies="currencies"
      :loading="rareLoading"
      :disabled="!currentAccountId"
      refresh-label="重新读取"
      @refresh="load"
    />

    <div
      v-if="adSupported"
      class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-gray-600 dark:border-amber-800/50 dark:bg-amber-900/15 dark:text-gray-300"
    >
      <span class="flex items-center gap-1.5">
        <span class="i-carbon-flash text-sm text-amber-600 dark:text-amber-400" />
        每轮货架可看广告刷新一次，成功后货架补满。
      </span>
      <button
        type="button"
        class="rounded-lg bg-amber-500 px-3 py-1.5 text-xs text-white font-medium transition disabled:cursor-not-allowed disabled:opacity-50 hover:bg-amber-600"
        :disabled="!currentAccountId || !rare || rareRefreshing"
        title="看广告刷新稀有货架"
        @click="refreshByAd"
      >
        {{ rareRefreshing ? '刷新中' : '看广告刷新' }}
      </button>
    </div>

    <div v-if="(error && rare) || notice" class="shop-message" :class="{ 'is-success': !!notice && !error }" role="status">
      <span>{{ error || notice }}</span>
      <button type="button" title="关闭消息" aria-label="关闭消息" @click="commerceStore.clearMessages">
        <span class="i-carbon-close" />
      </button>
    </div>

    <div v-if="!currentAccountId" class="rounded-lg bg-gray-50 p-8 text-center text-sm text-gray-500 dark:bg-gray-900/40 dark:text-gray-400">
      请先选择账号，再查看稀有商店。
    </div>
    <div v-else-if="rareLoading && !rare" class="rounded-lg bg-gray-50 p-8 text-center text-sm text-gray-500 dark:bg-gray-900/40 dark:text-gray-400">
      正在读取稀有商店...
    </div>
    <div v-else-if="error && !rare" class="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-600 dark:bg-red-900/20 dark:text-red-400">
      {{ error }}
    </div>
    <EmptyState v-else-if="!slots.length" title="当前没有稀有种子" description="可在游戏内看广告换架后再来购买" icon="i-carbon-star" />

    <div v-else class="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-3">
      <article
        v-for="slot in slots"
        :key="slot.index"
        class="min-h-[250px] min-w-0 flex flex-col overflow-hidden border rounded-lg bg-white shadow-sm dark:bg-gray-800"
        :class="slot.remaining > 0 ? 'border-gray-200 dark:border-gray-700' : 'border-gray-200 opacity-65 dark:border-gray-700'"
      >
        <div class="book-well relative grid aspect-square place-items-center">
          <span class="absolute left-0 top-0 rounded-br-lg bg-gray-100 px-2 py-0.5 text-[10px] text-gray-600 font-semibold dark:bg-gray-700 dark:text-gray-300">
            货架 {{ slot.index }}
          </span>
          <span
            v-if="slot.discountText"
            class="absolute right-0 top-0 rounded-bl-lg bg-red-50 px-2 py-0.5 text-[10px] text-red-600 font-semibold dark:bg-red-900/30 dark:text-red-300"
          >
            {{ slot.discountText }}
          </span>
          <span
            class="absolute bottom-1.5 right-2 rounded-full px-2 py-0.5 text-[10px] font-semibold"
            :class="slot.remaining > 0 ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-300' : 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-300'"
          >
            剩 {{ slot.remaining }} 颗
          </span>
          <CommerceItemImage :src="slot.reward.image" :alt="slot.reward.name" variant="book" />
        </div>

        <div class="min-h-[122px] flex flex-1 flex-col p-3">
          <div class="line-clamp-2 text-center text-sm text-gray-900 font-semibold dark:text-gray-100">
            {{ slot.reward.name }}
          </div>
          <div class="mt-1 text-center">
            <span class="text-xs text-gray-500 dark:text-gray-400">单价</span>
            <span class="ml-1 text-sm text-amber-600 font-bold dark:text-amber-400">{{ slot.price.count.toLocaleString() }}</span>
            <span class="ml-0.5 text-xs text-gray-500 dark:text-gray-400">{{ slot.price.name }}</span>
          </div>
          <div class="mt-1 text-center text-[11px] text-gray-500 dark:text-gray-400">
            整格 {{ (slot.price.count * slot.remaining).toLocaleString() }} {{ slot.price.name }}
          </div>
          <div class="mt-1.5 flex items-center justify-center gap-2 text-[11px] text-gray-500 dark:text-gray-400">
            <span>限购 {{ slot.boughtCount }}/{{ slot.totalLimit }}</span>
            <span v-if="slot.price.balance !== null">余额 {{ slot.price.balance?.toLocaleString() }}</span>
          </div>
          <p v-if="slot.status !== 'available'" class="mt-1 text-center text-[11px] text-amber-600 dark:text-amber-400">
            {{ statusText(slot) }}
          </p>
          <button
            type="button"
            class="mt-auto w-full rounded-lg bg-amber-500 px-3 py-1.5 text-sm text-white font-medium transition disabled:cursor-not-allowed disabled:opacity-50 hover:bg-amber-600"
            :disabled="!canBuy(slot)"
            :class="{ 'opacity-70': rarePurchasingIndex === slot.index }"
            @click="choose(slot)"
          >
            {{ rarePurchasingIndex === slot.index ? '购买中' : statusText(slot) }}
          </button>
        </div>
      </article>
    </div>

    <PurchaseDialog
      :open="dialogOpen"
      :goods="dialogGoods"
      :pending="rarePurchasingIndex !== null"
      limit-label="剩余库存"
      @confirm="confirmPurchase"
      @close="closeDialog"
    />
  </div>
</template>

<style scoped>
.rare-shop {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}
/* 图鉴同款图位：正方形软底，无渐变/描边，与 BookTile 观感一致。 */
.book-well {
  background: var(--ui-surface-soft);
}

.shop-message {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  border-radius: 0.75rem;
  padding: 0.6rem 0.9rem;
  font-size: 0.8125rem;
  background: rgb(254 242 242);
  color: rgb(220 38 38);
}
.shop-message.is-success {
  background: rgb(236 253 245);
  color: rgb(5 150 105);
}
.shop-message button {
  flex: none;
  opacity: 0.7;
}
.shop-message button:hover {
  opacity: 1;
}
:global(.dark) .shop-message {
  background: rgb(127 29 29 / 0.2);
  color: rgb(248 113 113);
}
:global(.dark) .shop-message.is-success {
  background: rgb(6 78 59 / 0.25);
  color: rgb(110 231 183);
}
</style>
