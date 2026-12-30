<script setup lang="ts">
/**
 * build 分区（原 RestaurantPanel.vue 里 `<template v-if|v-else-if="activeTab === 'build'">` 整段搬出）。
 *
 * 纯搬移：模板一字未改，状态与动作全部来自父组件 provide 的 RestaurantPanelContext。
 */
import { inject } from 'vue'
import { RESTAURANT_PANEL_KEY } from '../panel-context'

const {
  assetOk,
  build,
  busy,
  catalogFurnitureWithSkins,
  furnitureIconUrl,
  furnitureStockRows,
  furnitureTypeNearLimit,
  furnitureTypeRows,
  layoutDraft,
  layoutName,
  layoutSelectedCount,
  markAssetBroken,
  previewLayoutDraft,
  saveLayoutDraft,
  tabLoading,
} = inject(RESTAURANT_PANEL_KEY)!
</script>

<template>
  <div v-if="tabLoading" class="rest-state">
    <span class="rest-state__icon i-carbon-circle-dash is-spinning" aria-hidden="true" />
    <strong>读取装修…</strong>
  </div>
  <template v-else-if="build">
    <div class="rest-head">
      <div>
        <h1 class="rest-head__title">装修</h1>
        <p class="rest-head__desc">评分决定装修等级，等级决定能扩建到几级。家具按类型有上限，超了就摆不下。</p>
      </div>
      <div class="rs-pills">
        <span class="rs-pill is-brand">评分 {{ build.build?.score?.buildScore || 0 }}</span>
        <span class="rs-pill is-line">装修等级 {{ build.build?.score?.decorLevel ?? 0 }}</span>
      </div>
    </div>

    <dl class="rs-strip">
      <div><dt>装修评分</dt><dd>{{ build.build?.score?.buildScore || 0 }}<small>/ {{ (Number(build.build?.score?.buildScore || 0) * 1.1).toFixed(0) }}</small></dd></div>
      <div><dt>家具总数</dt><dd>{{ build.inventory?.totalCount || 0 }}<small>件</small></dd></div>
      <div><dt>当前布局</dt><dd class="is-text">{{ build.build?.layout?.name || '--' }}<small>{{ build.build?.layout?.furnitureCount || 0 }} 件</small></dd></div>
      <div><dt>下级扩建</dt><dd class="is-text">{{ build.build?.expansion?.nextLevelCost?.count || '已满级' }}<small>{{ build.build?.expansion?.nextLevelCost ? `×${build.build.expansion.nextLevelCost.itemId}` : '' }}</small></dd></div>
    </dl>

    <div class="rest-build-split">
      <section class="rest-panel">
        <div class="rest-panel__head">
          <div>
            <h2>家具库存</h2>
            <p class="rest-panel__sub">按类型统计件数，接近上限时先扩家具位再买</p>
          </div>
          <span class="rs-pill is-line">共 {{ build.inventory?.totalCount || 0 }} 件</span>
        </div>
        <div v-if="furnitureTypeRows.length" class="rest-type-bars">
          <div v-for="row in furnitureTypeRows" :key="row.typeId" class="rest-type-bar">
            <span>{{ row.name }}</span>
            <div class="rs-bar" :class="{ 'is-warn': row.isNearLimit }"><i :style="{ width: `${row.percent}%` }" /></div>
            <span class="rest-type-bar__n" :class="{ 'is-warn': row.isNearLimit }">{{ row.owned }} / {{ row.limit }}</span>
          </div>
        </div>
        <p v-else class="rest-empty">服务端没有返回按类型的家具上限</p>
        <div v-if="furnitureTypeNearLimit.length" class="rest-legend">
          <span class="rs-dot is-warn" aria-hidden="true" />
          <span>{{ furnitureTypeNearLimit.map(row => row.name).join('、') }}快满，再买要先进扩建</span>
        </div>
        <div class="rest-sub-title">已拥有明细（{{ furnitureStockRows.length }} 种）</div>
        <div v-if="furnitureStockRows.length" class="tile-grid">
          <div v-for="item in furnitureStockRows" :key="item.furnitureId" class="tile">
            <div class="tile__skins">
              <span
                v-for="skin in item.skins"
                :key="skin.skinId"
                class="tile__icon"
                :title="`皮肤 ${skin.skinId} · ${skin.count} 件`"
                aria-hidden="true"
              >
                <img
                  v-if="assetOk(furnitureIconUrl(skin.skinId))"
                  :src="furnitureIconUrl(skin.skinId)"
                  alt=""
                  loading="lazy"
                  @error="markAssetBroken(furnitureIconUrl(skin.skinId))"
                >
                <span v-else class="i-carbon-cube" />
              </span>
            </div>
            <span class="tile__label">{{ item.furnitureType || item.name }}</span>
            <strong class="tile__value">×{{ item.count }}</strong>
            <span class="tile__hint">#{{ item.furnitureId }} · {{ item.skins.length }} 种皮肤</span>
          </div>
        </div>
        <p v-else class="rest-empty">没有家具（服务端没返回家具实例）</p>
      </section>

      <div class="rest-stack">
        <section class="rest-panel">
          <div class="rest-panel__head"><h2>扩建</h2></div>
          <dl class="rest-kv">
            <div><dt>当前等级</dt><dd>Lv.{{ build.build?.expansion?.level ?? 0 }}</dd></div>
            <div><dt>下级所需</dt><dd>{{ build.build?.expansion?.nextLevelCost?.count || '已满级' }} {{ build.build?.expansion?.nextLevelCost?.itemId || '' }}</dd></div>
            <div><dt>装修评分</dt><dd>{{ build.build?.score?.buildScore || 0 }}</dd></div>
            <div><dt>装修等级</dt><dd>{{ build.build?.score?.buildLevel ?? 0 }}</dd></div>
          </dl>
          <button type="button" class="btn" style="width:100%" disabled>扩建（需回游戏内操作）</button>
        </section>

        <section class="rest-panel">
          <div class="rest-panel__head">
            <h2>布局方案 {{ build.layouts?.length || 0 }}</h2>
          </div>
          <div v-if="build.layouts?.length" class="rest-legend-list">
            <div v-for="layout in build.layouts" :key="layout.layoutId" class="rest-order">
              <span class="rs-dot" :class="layout.active ? '' : 'is-line'" aria-hidden="true" />
              <div class="rest-order__main">
                <strong>{{ layout.name || layout.layoutId }}</strong>
                <div class="rest-order__meta">{{ layout.furnitureCount }} 件 · 槽位 {{ layout.slot }}</div>
              </div>
              <span class="rs-pill" :class="layout.active ? 'is-brand' : 'is-line'">{{ layout.active ? '当前' : '未启用' }}</span>
            </div>
          </div>
          <p v-else class="rest-empty">当前布局：{{ build.build?.layout?.name || '--' }}</p>
        </section>
      </div>
    </div>

    <!-- 布局保存：勾选家具 + 坐标 → 预览评分 / 保存 -->
    <section v-if="layoutDraft.length" class="rest-panel">
      <div class="rest-panel__head">
        <div>
          <h2>保存布局（已勾选 {{ layoutSelectedCount }} / {{ layoutDraft.length }} 件）</h2>
          <p class="rest-panel__sub">勾选要摆放的家具并填坐标，先预览评分再保存；保存会按服务端扣装修消耗。</p>
        </div>
        <div class="rs-pills">
          <input v-model="layoutName" type="text" class="rest-search" maxlength="20" placeholder="布局名称" aria-label="布局名称">
          <button type="button" class="btn btn--sm" :disabled="busy || !layoutSelectedCount" @click="previewLayoutDraft">预览评分</button>
          <button type="button" class="btn btn--sm btn--primary" :disabled="busy || !layoutSelectedCount" @click="saveLayoutDraft">保存布局</button>
        </div>
      </div>
      <div class="rest-table-wrap">
        <table class="rest-table">
          <thead>
            <tr>
              <th>摆放</th>
              <th>家具实例</th>
              <th class="is-num">区域</th>
              <th class="is-num">X</th>
              <th class="is-num">Y</th>
              <th class="is-num">朝向</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in layoutDraft" :key="row.instanceId">
              <td><input v-model="row.selected" type="checkbox" :aria-label="`摆放 ${row.instanceId}`"></td>
              <td>#{{ row.instanceId }} · 家具 {{ row.furnitureId }}</td>
              <td class="is-num"><input v-model.number="row.zoneId" type="number" min="1" max="99" class="rest-num"></td>
              <td class="is-num"><input v-model.number="row.x" type="number" min="0" max="99" class="rest-num"></td>
              <td class="is-num"><input v-model.number="row.y" type="number" min="0" max="99" class="rest-num"></td>
              <td class="is-num"><input v-model.number="row.direction" type="number" min="0" max="9" class="rest-num"></td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section v-if="catalogFurnitureWithSkins.length" class="rest-panel">
      <details>
        <summary class="rest-detail__summary">
          <strong>家具图鉴 {{ catalogFurnitureWithSkins.length }} 件</strong>
          <span class="rest-panel__sub">点开看全部皮肤 · 已拥有的皮肤标绿</span>
        </summary>
        <div class="tile-grid tile-grid--wide" style="margin-top:16px">
          <div
            v-for="item in catalogFurnitureWithSkins"
            :key="item.id"
            class="tile tile--catalog"
            :class="{ 'is-owned': item.owned > 0 }"
          >
            <div class="slot__top">
              <span class="rest-slot__pos">{{ item.furnitureType }}</span>
              <span class="rs-pill is-line">评分 {{ item.score }}</span>
            </div>
            <strong class="tile__label">{{ item.furnitureType }} #{{ item.id }}</strong>
            <div class="skin-grid">
              <span
                v-for="skin in item.skins"
                :key="skin.skinId"
                class="rest-skin"
                :class="{ 'is-owned': item.ownedSkins.some(s => String(s.skinId) === String(skin.skinId)) }"
                :title="`皮肤 ${skin.skinId}`"
              >
                <img
                  v-if="assetOk(furnitureIconUrl(skin.skinId))"
                  :src="furnitureIconUrl(skin.skinId)"
                  alt=""
                  loading="lazy"
                  @error="markAssetBroken(furnitureIconUrl(skin.skinId))"
                >
                <span v-else>{{ String(skin.skinId).slice(-2) }}</span>
              </span>
            </div>
            <span class="tile__hint">已有 {{ item.ownedSkins.length }} / {{ item.skins.length }} 款皮肤 · 共 {{ item.owned }} 件</span>
          </div>
        </div>
      </details>
    </section>
  </template>
</template>
