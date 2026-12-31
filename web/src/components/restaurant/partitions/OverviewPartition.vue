<script setup lang="ts">
/**
 * 概览分区（原 RestaurantPanel.vue 里 `<template v-if="activeTab === 'overview'">` 整段搬出）。
 *
 * 纯搬移：模板一字未改，状态与动作全部来自父组件 provide 的 RestaurantPanelContext；
 * 运行日志仍由父级透传同名插槽 #overview-log（Restaurant.vue 传 RunLogCard，预览脚本也走这条）。
 */
import { computed, inject } from 'vue'
import { RESTAURANT_PANEL_KEY } from '../panel-context'

const {
  assetOk,
  busy,
  durText,
  effectCount,
  goSection,
  hasOfflineSettlement,
  initialOf,
  load,
  loading,
  markAssetBroken,
  nowGain,
  openBusinessTasks,
  overview: overviewSource,
  patrolCountdown,
  patrolHint,
  pendingAction,
  progressPercent,
  readyOrders,
  restaurantRemainSec,
  restockSlotCount,
  runAction,
  slotCapacity,
  slotGroups,
  slotIconUrl,
  slotOrderLabel,
  slotPercent,
  slotRemaining,
  slotSellText,
  slotState,
  slotStateLabel,
  slotStats,
  study,
  timeText,
} = inject(RESTAURANT_PANEL_KEY)!

/**
 * 父组件只在 `overview` 有值时才渲染本分区（`<main v-else-if="overview">`），
 * 所以这里按非空断言收窄类型：模板仍在原位置按 `overview.xxx` 读取，一字未改。
 */
const overview = computed(() => overviewSource.value!)
</script>

<template>
  <!-- 灶台条：店名 / 等级进度 / 金币 / 巡查倒计时，一条读完 -->
  <div class="rest-stove">
    <div class="rest-stove__id">
      <div class="rest-stove__name">
        <h1>{{ overview?.profile?.name || '餐厅' }}</h1>
        <span v-if="overview?.profile" class="rs-pill is-brand">Lv.{{ overview.profile.level }}</span>
        <span v-if="overview?.profile" class="rs-pill">{{ overview.profile.cuisineName || '未定菜系' }}</span>
        <span class="rs-pill" :class="overview.created ? 'is-brand' : ''">{{ overview.created ? '营业中' : '未开业' }}</span>
      </div>
      <div class="rest-stove__meta">
        等级经验
        <b>{{ overview.progress?.exp ?? 0 }}<template v-if="overview.progress?.nextLevelExp"> / {{ overview.progress.nextLevelExp }}</template></b>
      </div>
      <div class="rs-bar rest-stove__bar"><i :style="{ width: `${progressPercent}%` }" /></div>
    </div>
    <div class="rest-stove__figures">
      <div class="rest-stove__now">
        <!-- 方案 A：顾客由服务端按营业预测自动售卖，收益持续入账，没有「到点订单 / 离线结算」可领。
             此时显示预测时薪，避免永远停在「现在能拿 0 金币 · 没有到点订单」显得没在赚钱。 -->
        <template v-if="nowGain.orders || hasOfflineSettlement">
          <span class="rest-stove__label">现在能拿</span>
          <strong class="rest-stove__num">{{ nowGain.offlineCoin }}</strong>
          <span class="rest-stove__unit">金币</span>
          <p class="rest-stove__sub">
            {{ nowGain.orders ? `${nowGain.orders} 单到点未结算` : '待领离线收益' }}
            <template v-if="overview.social?.trashes?.length"> · {{ overview.social.trashes.length }} 处垃圾</template>
            <template v-if="restockSlotCount"> · {{ restockSlotCount }} 槽待补</template>
          </p>
        </template>
        <template v-else>
          <span class="rest-stove__label">自动营业 · 每小时约</span>
          <strong class="rest-stove__num">{{ overview.forecast?.coinPerHour || 0 }}</strong>
          <span class="rest-stove__unit">金币</span>
          <p class="rest-stove__sub">
            收益自动入账，无需领取
            <template v-if="overview.social?.trashes?.length"> · {{ overview.social.trashes.length }} 处垃圾</template>
            <template v-if="restockSlotCount"> · {{ restockSlotCount }} 槽待补</template>
          </p>
        </template>
      </div>
      <dl class="rest-stove__stats">
        <div><dt>美食金币</dt><dd>{{ overview.wallet?.coin || 0 }}</dd></div>
        <div><dt>爆单积分</dt><dd>{{ overview.wallet?.bpPoint || 0 }}</dd></div>
        <div><dt>装修评分</dt><dd>{{ overview.build?.score?.buildScore || 0 }}</dd></div>
        <div>
          <dt>下次巡查</dt>
          <dd :title="patrolHint" :class="{ 'is-hot': restaurantRemainSec !== null && restaurantRemainSec <= 60 }">{{ patrolCountdown }}</dd>
        </div>
      </dl>
    </div>
  </div>

  <!-- 概览中段：左店内动态，右「现在条 + 底部跳转」组合卡 -->
  <div class="rest-midrow">
  <!-- 店内动态：在座 / 离线与预测 / 生效中 合成一张卡 -->
  <section class="rest-panel rest-dyn-panel">
    <div class="rest-panel__head">
      <h2>店内动态</h2>
      <div class="rs-pills">
        <span v-if="overview.openOrders?.length" class="rs-pill" :class="{ 'is-accent': readyOrders.length }">在座 {{ overview.openOrders.length }} 单</span>
        <span v-if="readyOrders.length" class="rs-pill is-accent">{{ readyOrders.length }} 到点</span>
        <span v-if="effectCount" class="rs-pill is-warn">生效中 {{ effectCount }}</span>
      </div>
    </div>
    <div class="rest-dyn">
      <!-- 营业与离线 -->
      <div class="rest-dyn__col">
        <h3 class="rest-dyn__title">营业与离线</h3>
        <dl class="rest-kv">
          <div>
            <dt>营业预测</dt>
            <dd>
              <template v-if="overview.forecast">{{ overview.forecast.coinPerHour }} 金币/时 · {{ overview.forecast.ordersPerHour }} 单/时</template>
              <template v-else>—</template>
            </dd>
          </div>
          <div v-if="overview.forecast?.expPerHour">
            <dt>经验预测</dt>
            <dd>{{ overview.forecast.expPerHour }} 经验/时</dd>
          </div>
          <div v-if="overview.forecast?.sellOutAtMs">
            <dt>预计售罄</dt>
            <dd>{{ timeText(Number(overview.forecast.sellOutAtMs)) }}</dd>
          </div>
          <template v-if="hasOfflineSettlement && overview.offlineSettlement">
            <div>
              <dt>离线结算</dt>
              <dd class="is-warn">{{ overview.offlineSettlement.coin }} 金币 · {{ overview.offlineSettlement.exp }} 经验</dd>
            </div>
            <div>
              <dt>离线时长</dt>
              <dd>{{ durText(Number(overview.offlineSettlement.offlineSeconds || 0) * 1000) }}</dd>
            </div>
            <div v-if="overview.offlineSettlement.mainSoldCount || overview.offlineSettlement.sideSoldCount">
              <dt>离线售出</dt>
              <dd>主餐 {{ overview.offlineSettlement.mainSoldCount || 0 }} 份 · 配餐 {{ overview.offlineSettlement.sideSoldCount || 0 }} 份</dd>
            </div>
          </template>
        </dl>
        <p class="rest-hint">
          在线 / 离线都照常营业：按营业预测自动售卖，金币与经验自动入美食金币，不用手动领
        </p>
        <button
          v-if="hasOfflineSettlement"
          type="button"
          class="btn rest-kv__action"
          :disabled="busy"
          @click="runAction('/api/restaurant/offline/claim', {}, '离线收益已入账')"
        >
          {{ pendingAction.endsWith('/offline/claim') ? '领取中…' : '领离线收益' }}
        </button>
      </div>

      <!-- 生效中：Buff / 别人在学我 -->
      <div v-if="overview.buffs?.length || overview.learners?.length" class="rest-dyn__col">
        <h3 class="rest-dyn__title">生效中</h3>
        <div class="rest-order-list rest-dyn__list">
          <div v-for="buff in overview.buffs" :key="`ov-buff-${buff.cfgId}`" class="rest-order">
            <span class="rs-dot is-warn" />
            <div class="rest-order__main">
              <strong>{{ buff.name || buff.cfgId }} {{ buff.effectValue }}</strong>
              <div class="rest-order__meta">
                <template v-if="buff.endTime">到 {{ timeText(Number(buff.endTime) * 1000) }} 失效</template>
                <template v-else>全程有效</template>
              </div>
            </div>
          </div>
          <div v-for="learner in overview.learners" :key="`ov-learner-${learner.dishId}-${learner.name}`" class="rest-order">
            <span class="rs-dot is-danger" />
            <div class="rest-order__main">
              <strong>{{ learner.name || '好友' }} 在学我的 {{ learner.dishName || learner.dishId }}</strong>
              <div class="rest-order__meta">
                已学 {{ durText(Number(learner.learnedSec || 0) * 1000) }} / {{ durText(Number(learner.planStudySec || 0) * 1000) }}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>

  <!-- 右侧组合模块：现在条 + 底部偷学与任务跳转 -->
  <div class="rest-side">
    <!-- 下次巡查：标题行右侧放按钮，换行显示倒计时 -->
    <div class="rest-now" :class="{ 'is-quiet': !readyOrders.length }">
      <div class="rest-now__head">
        <h3 class="rest-now__title">
          <span class="rs-dot" :class="readyOrders.length ? 'is-accent' : ''" />
          下次巡查
        </h3>
        <div class="rest-now__acts">
          <button type="button" class="btn btn--ghost btn--sm" :disabled="loading || busy" @click="load(true)">
            <span class="i-carbon-renew" :class="{ 'is-spinning': loading }" aria-hidden="true" />
            {{ loading ? '读取中…' : '刷新' }}
          </button>
          <button type="button" class="btn btn--primary" @click="goSection('business')">
            去营业
          </button>
        </div>
      </div>
      <div class="rest-now__body">
        <strong class="rest-now__clock" :title="patrolHint">{{ patrolCountdown }}</strong>
        <span class="rest-now__hint">
          <template v-if="readyOrders.length">{{ readyOrders.length }} 单已到点未结算，收益还在顾客桌上</template>
          <template v-else>自动营业中，收益持续入账</template>
        </span>
      </div>
    </div>

    <!-- 底部：偷学与任务 chips，只做跳转 -->
    <div class="rest-foot">
      <div class="rs-pills">
        <span class="rs-pill">我在学 {{ study?.dispatches?.length || 0 }}</span>
        <span class="rs-pill" :class="(study?.recallingCount || 0) > 0 ? 'is-warn' : ''">可召回 {{ study?.recallingCount || 0 }}</span>
        <span class="rs-pill" :class="(study?.payableCount || 0) > 0 ? 'is-warn' : ''">待交学费 {{ study?.payableCount || 0 }}</span>
        <span class="rs-pill">别人在学我 {{ study?.learners?.length || 0 }}</span>
        <span class="rs-pill" :class="(study?.exposableCount || 0) > 0 ? 'is-danger' : ''">可曝光 {{ study?.exposableCount || 0 }}</span>
        <span v-if="study?.dailyTuition?.cap" class="rs-pill is-line">
          今日学费 {{ study.dailyTuition.earned?.count || 0 }} / {{ study.dailyTuition.cap.count }}
        </span>
      </div>
      <div class="rs-pills">
        <button type="button" class="btn btn--ghost btn--sm" @click="goSection('study')">去偷学</button>
        <button type="button" class="btn btn--ghost btn--sm" @click="openBusinessTasks">我的任务</button>
      </div>
    </div>
  </div>
  </div>

  <!-- 一行两栏：左运行日志（页面通过插槽传入），右出餐口 -->
  <div class="rest-ovrow" :class="{ 'has-log': !!$slots['overview-log'] }">
    <div v-if="$slots['overview-log']" class="rest-log">
      <slot name="overview-log" />
    </div>

    <!-- 出餐口：6 个槽位横排，主餐 / 配餐分组 -->
    <section class="rest-panel rest-slot-panel">
      <div class="rest-panel__head">
        <div>
          <h2>出餐口</h2>
          <p class="rest-panel__sub">
            主餐 / 配餐各一组，按预测自动售卖，库存见底会停售。补货与结算在「营业」页
          </p>
        </div>
        <div class="rs-pills">
          <span class="rs-pill">{{ slotStats.ready }} 已上架</span>
          <span v-if="restockSlotCount" class="rs-pill is-warn">{{ restockSlotCount }} 待补货</span>
          <span v-if="overview.forecast?.sellOutAtMs" class="rs-pill is-line">预计 {{ timeText(Number(overview.forecast.sellOutAtMs)) }} 售罄</span>
          <span class="rs-pill is-line">{{ slotStats.unlocked }} / {{ slotStats.total }} 已解锁</span>
        </div>
      </div>

      <div v-for="group in slotGroups" :key="group.key" class="rest-slot-group">
        <span class="rest-slot-group__label">{{ group.label }}</span>
        <div class="rest-slots">
          <div
            v-for="slot in group.slots"
            :key="`ov-${slot.slotType}-${slot.slotId}`"
            class="rest-slot"
            :class="`is-${slotState(slot)}`"
          >
            <div class="rest-slot__top">
              <span class="rest-slot__pos">{{ slotOrderLabel(slot) }}</span>
              <span
                class="rs-pill"
                :class="slotState(slot) === 'warn' ? 'is-warn' : (slotState(slot) === 'out' ? '' : (slotState(slot) === 'locked' ? 'is-line' : 'is-brand'))"
              >
                {{ slotStateLabel(slot) }}
              </span>
            </div>
            <div class="rest-slot__dish">
              <span class="rest-slot__tile" :class="{ 'is-muted': slotState(slot) === 'locked' || slotState(slot) === 'out' }">
                <img
                  v-if="slot.unlocked !== false && assetOk(slotIconUrl(slot))"
                  :src="slotIconUrl(slot)"
                  alt=""
                  @error="markAssetBroken(slotIconUrl(slot))"
                >
                <template v-else>
                  {{ slot.unlocked === false ? '锁' : initialOf(slot.name, '菜') }}
                </template>
              </span>
              <span class="rest-slot__name">
                <strong>{{ slot.unlocked === false ? `${slot.slotTypeName || '槽位'} ${slot.slotId}` : (slot.name || '空槽位') }}</strong>
                <span v-if="slot.unlocked === false" class="rest-slot__note">餐厅 Lv.{{ slot.unlockLevel ?? '?' }} 解锁</span>
                <span v-else class="rest-slot__note">
                  <template v-if="slot.dishUnlockLevel">菜品 Lv.{{ slot.dishUnlockLevel }}<template v-if="slot.cookTimeMs"> · </template></template>
                  {{ slot.cookTimeMs ? `烹饪 ${durText(slot.cookTimeMs)}` : '' }}
                </span>
              </span>
            </div>
            <div class="rest-slot__stock">
              <span v-if="slot.unlocked === false">暂无菜品</span>
              <span v-else><b>{{ slotRemaining(slot) }}</b> / {{ slotCapacity(slot) || '—' }} 份</span>
              <span>{{ slot.unlocked === false ? '' : slotSellText(slot) }}</span>
            </div>
            <div class="rs-bar rs-bar--thin"><i :style="{ width: `${slotPercent(slot)}%` }" /></div>
          </div>
        </div>
      </div>

      <p v-if="!slotGroups.length" class="rest-empty">
        还没有上架任何菜品，去「营业」页补货
      </p>
    </section>
  </div>

</template>
