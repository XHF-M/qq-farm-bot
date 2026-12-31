<script setup lang="ts">
/**
 * recipes 分区（原 RestaurantPanel.vue 里 `<template v-if|v-else-if="activeTab === 'recipes'">` 整段搬出）。
 *
 * 纯搬移：模板一字未改，状态与动作全部来自父组件 provide 的 RestaurantPanelContext。
 */
import { inject } from 'vue'
import { RESTAURANT_PANEL_KEY } from '../panel-context'

const {
  RECIPE_FILTERS,
  assetOk,
  busy,
  canResearch,
  clearRecipeFilters,
  clearRecipeRedDot,
  confirmResearch,
  confirmTrial,
  dishIconUrl,
  durText,
  goSection,
  initialOf,
  isRecipeRevealed,
  isResearching,
  openResearch,
  openTrial,
  overview,
  recipeCuisineRows,
  recipeCurrentGroup,
  recipeFilter,
  recipeFilterActive,
  recipeFilterLabel,
  recipePillTone,
  recipeQuery,
  recipeRows,
  recipeStateText,
  recipeStats,
  recipes,
  researchRemainText,
  researchTarget,
  researchingDishId,
  revealRecipe,
  revealTarget,
  revealingDishId,
  selectedCuisineId,
  speedUpRecipeResearch,
  speedingDishId,
  tabLoading,
  toggleTrialIngredient,
  trialIngredientOptions,
  trialQuery,
  trialSelected,
  trialTarget,
  markAssetBroken,
} = inject(RESTAURANT_PANEL_KEY)!
</script>

<template>
  <div v-if="tabLoading" class="rest-state">
    <span class="rest-state__icon i-carbon-circle-dash is-spinning" aria-hidden="true" />
    <strong>读取菜谱…</strong>
  </div>
  <template v-else-if="recipes">
    <div class="rest-head">
      <div>
        <p class="rest-head__desc">{{ recipeStats.total }} 道全在配置里，有进度的是你碰过的。先筛「可研发」，再按菜系一列看下去。</p>
      </div>
      <div class="rest-head__tools">
        <input
          v-model="recipeQuery"
          type="text"
          class="rest-search"
          placeholder="搜菜名"
          aria-label="搜菜名"
        >
        <div class="rest-seg" role="tablist" aria-label="菜谱筛选">
          <button
            v-for="item in RECIPE_FILTERS"
            :key="item.key"
            type="button"
            role="tab"
            :aria-selected="recipeFilter === item.key"
            :class="{ 'is-on': recipeFilter === item.key }"
            @click="recipeFilter = item.key"
          >
            {{ item.label }}
          </button>
        </div>
        <button type="button" class="btn btn--sm btn--ghost" :disabled="busy" @click="clearRecipeRedDot">清红点</button>
      </div>
    </div>

    <dl class="rs-strip">
      <div><dt>配置总数</dt><dd>{{ recipeStats.total }}<small>道</small></dd></div>
      <div><dt>已学会</dt><dd>{{ recipeStats.learned }}<small>道</small></dd></div>
      <div><dt>研发中</dt><dd>{{ recipeStats.researching }}<small>道</small></dd></div>
      <div><dt>可研发</dt><dd class="is-accent">{{ recipeStats.canResearch }}<small>道</small></dd></div>
    </dl>

    <div class="rest-recipe-split">
      <section class="rest-panel rest-cuisine">
        <div class="rest-cuisine__head">菜系</div>
        <div class="rest-cuisine__list">
          <button
            v-for="row in recipeCuisineRows"
            :key="row.cuisineId"
            type="button"
            class="rest-cuisine__item"
            :class="{ 'is-active': selectedCuisineId === row.cuisineId }"
            @click="selectedCuisineId = row.cuisineId"
          >
            <span>{{ row.name }}<template v-if="row.isCurrent"> · 当前</template></span>
            <span class="rest-cuisine__n">{{ row.learned }}/{{ row.total }}</span>
          </button>
        </div>
      </section>

      <section class="rest-panel">
        <div class="rest-panel__head">
          <div>
            <h2>
              {{ recipeCurrentGroup?.name || '菜谱' }} · {{ recipeFilterLabel }}
              <template v-if="!recipeFilterActive"> {{ recipeRows.length }} 道</template>
            </h2>
            <p class="rest-panel__sub">
              当前菜系 {{ overview?.profile?.cuisineName || '未定' }} · 研发只开放当前菜系 · 到点自动学会（可用时钟加速） · 换菜系 {{ recipes.cuisineChangesUsed }} 次
            </p>
          </div>
          <button v-if="recipeFilterActive" type="button" class="btn btn--sm btn--ghost" @click="clearRecipeFilters">清空筛选</button>
          <span v-else class="rs-pill is-line">研发按配方扣食材</span>
        </div>

        <div v-if="recipeRows.length" class="rest-table-wrap">
          <table class="rest-table">
            <thead>
              <tr>
                <th>菜品</th>
                <th class="is-num">熟练度</th>
                <th class="is-num">单份售价</th>
                <th class="is-num">烹饪时长</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="recipe in recipeRows" :key="recipe.dishId" :class="{ 'is-hot': canResearch(recipe) }">
                <td>
                  <div class="rest-table__name">
                    <span class="rest-slot__tile rest-slot__tile--sm" aria-hidden="true">
                      <img
                        v-if="assetOk(dishIconUrl(recipe.dishId))"
                        :src="dishIconUrl(recipe.dishId)"
                        alt=""
                        loading="lazy"
                        @error="markAssetBroken(dishIconUrl(recipe.dishId))"
                      >
                      <template v-else>{{ initialOf(recipe.name, '菜') }}</template>
                    </span>
                    <span>
                      <strong>{{ recipe.name || recipe.dishId }}</strong>
                      <span v-if="recipe.trial?.ingredients?.length" class="rest-table__sub">
                        配料 {{ recipe.trial.ingredients.length }} 种<template v-if="recipe.trial.failCount"> · 试做失败 {{ recipe.trial.failCount }} 次</template>
                      </span>
                      <span v-else-if="recipe.cond" class="rest-table__sub">{{ recipe.cond }}</span>
                      <span v-else-if="recipe.dishType" class="rest-table__sub">{{ recipe.dishType }}</span>
                    </span>
                  </div>
                </td>
                <td class="is-num">
                  <template v-if="recipe.hasProgress !== false">{{ recipe.proficiency }} / {{ recipe.proficiencyCap }}</template>
                  <template v-else>—</template>
                </td>
                <td class="is-num">{{ recipe.sellPrice?.count ?? '—' }}</td>
                <td class="is-num">{{ durText(recipe.cookTimeMs) }}</td>
                <td>
                  <span class="rs-pill" :class="recipePillTone(recipe)">{{ recipeStateText(recipe) }}</span>
                  <span v-if="isResearching(recipe) && researchRemainText(recipe)" class="rest-table__sub">{{ researchRemainText(recipe) }}</span>
                </td>
                <td>
                  <div class="rs-pills">
                    <button
                      v-if="canResearch(recipe)"
                      type="button"
                      class="btn btn--sm btn--primary"
                      :disabled="busy || researchingDishId === recipe.dishId"
                      @click="openResearch(recipe)"
                    >
                      {{ researchingDishId === recipe.dishId ? '研发中…' : '研发' }}
                    </button>
                    <button
                      v-else-if="recipe.learned"
                      type="button"
                      class="btn btn--sm"
                      @click="goSection('business')"
                    >
                      上架 / 补货
                    </button>
                    <button
                      v-else-if="isResearching(recipe)"
                      type="button"
                      class="btn btn--sm btn--primary"
                      :disabled="busy || speedingDishId === recipe.dishId"
                      title="消耗 1 个时钟道具（1035）缩短研发时间"
                      @click="speedUpRecipeResearch(recipe, 1)"
                    >
                      {{ speedingDishId === recipe.dishId ? '加速中…' : '时钟加速' }}
                    </button>
                    <button v-else type="button" class="btn btn--sm" disabled>研发</button>
                    <button
                      v-if="!recipe.learned && recipe.hasProgress !== false && !isResearching(recipe)"
                      type="button"
                      class="btn btn--sm"
                      :disabled="busy"
                      @click="openTrial(recipe)"
                    >
                      试做
                    </button>
                    <button
                      v-if="recipe.trial?.canReveal || isRecipeRevealed(recipe)"
                      type="button"
                      class="btn btn--sm"
                      :class="{ 'btn--primary': recipe.trial?.canReveal && !isRecipeRevealed(recipe) }"
                      :disabled="busy || revealingDishId === recipe.dishId"
                      @click="revealRecipe(recipe)"
                    >
                      {{ revealingDishId === recipe.dishId ? '揭示中…' : (isRecipeRevealed(recipe) ? '已揭示 · 查看' : '查看配方') }}
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-else class="rest-empty-box">
          <strong>这个筛选下没有菜</strong>
          <p>当前条件：{{ recipeCurrentGroup?.name || '全部菜系' }} · {{ recipeFilterLabel }}<template v-if="recipeQuery.trim()"> · 关键词「{{ recipeQuery.trim() }}」</template>。换个菜系或清掉关键词。</p>
          <button type="button" class="btn btn--sm" @click="clearRecipeFilters">清空筛选</button>
        </div>
      </section>
    </div>

    <!-- 研发确认 -->
    <Teleport to="body">
      <div v-if="researchTarget" class="rest-modal" role="dialog" aria-label="研发确认" @click.self="researchTarget = null">
        <div class="rest-modal__panel">
          <div class="rest-modal__head">
            <h3>研发 · {{ researchTarget.name || researchTarget.dishId }}</h3>
            <button type="button" class="rest-modal__close" aria-label="关闭" @click="researchTarget = null">×</button>
          </div>
          <div class="rest-modal__body">
            <div class="rest-modal__row"><span>研发消耗</span><b>{{ researchTarget.researchCost ? `${researchTarget.researchCost.count} 美食金币` : '按配方扣食材' }}</b></div>
            <div class="rest-modal__row"><span>研发时长</span><b>{{ durText(researchTarget.researchTimeMs || 0) }}</b></div>
            <div class="rest-modal__row"><span>当前熟练度</span><b>{{ researchTarget.proficiency }} / {{ researchTarget.proficiencyCap }}</b></div>
            <p class="rest-modal__note">开始后按配方扣一次消耗，到点由服务端自动结算成「已学会」，也可用时钟道具（1035）加速。</p>
          </div>
          <div class="rest-modal__foot">
            <button type="button" class="btn" @click="researchTarget = null">取消</button>
            <button type="button" class="btn btn--primary" :disabled="busy" @click="confirmResearch()">开始研发</button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- 试做：选食材提交 TrialRecipe -->
    <Teleport to="body">
      <div v-if="trialTarget" class="rest-modal" role="dialog" aria-label="试做" @click.self="trialTarget = null">
        <div class="rest-modal__panel rest-modal__panel--trial">
          <div class="rest-modal__head">
            <div>
              <h3>试做 · {{ trialTarget.name || trialTarget.dishId }}</h3>
              <p class="rest-modal__sub">勾选食材提交一次试做；失败累计到一定次数后可查看配方。</p>
            </div>
            <button type="button" class="rest-modal__close" aria-label="关闭" @click="trialTarget = null">×</button>
          </div>
          <div class="rest-modal__body">
            <div class="rest-trial__bar">
              <input
                v-model="trialQuery"
                type="text"
                class="rest-search rest-trial__search"
                placeholder="搜食材名 / ID"
                aria-label="搜食材"
              >
              <span class="rest-trial__count">已选 <b>{{ trialSelected.length }}</b> / {{ recipes?.ingredients?.length || 0 }}</span>
            </div>
            <div v-if="trialIngredientOptions.length" class="rest-trial__grid">
              <button
                v-for="item in trialIngredientOptions"
                :key="item.ingredientId"
                type="button"
                class="rest-trial__chip"
                :class="{ 'is-on': trialSelected.includes(String(item.ingredientId)) }"
                :aria-pressed="trialSelected.includes(String(item.ingredientId))"
                @click="toggleTrialIngredient(String(item.ingredientId))"
              >
                {{ item.name || `#${item.ingredientId}` }}
              </button>
            </div>
            <p v-else class="rest-trial__empty">没有匹配「{{ trialQuery.trim() }}」的食材，换个关键词或清空搜索。</p>
          </div>
          <div class="rest-modal__foot">
            <button type="button" class="btn" @click="trialTarget = null">取消</button>
            <button type="button" class="btn btn--primary" :disabled="busy || !trialSelected.length" @click="confirmTrial">提交试做</button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- 配方揭示结果：食材清单 + 本次消耗 -->
    <Teleport to="body">
      <div v-if="revealTarget" class="rest-modal" role="dialog" aria-label="已揭示配方" @click.self="revealTarget = null">
        <div class="rest-modal__panel">
          <div class="rest-modal__head">
            <h3>配方 · {{ revealTarget.dishName }}</h3>
            <button type="button" class="rest-modal__close" aria-label="关闭" @click="revealTarget = null">×</button>
          </div>
          <div class="rest-modal__body">
            <p class="rest-modal__note">这道菜需要的食材（共 {{ revealTarget.ingredients.length }} 种）：</p>
            <div v-if="revealTarget.ingredients.length" class="rest-ing-grid">
              <span
                v-for="item in revealTarget.ingredients"
                :key="item.ingredientId"
                class="rs-pill is-line"
              >
                {{ item.name || `#${item.ingredientId}` }}
              </span>
            </div>
            <p v-else class="rest-modal__note">服务端没有返回食材清单。</p>
            <div v-if="revealTarget.costs.length" class="rest-modal__row">
              <span>本次消耗</span>
              <b>
                <template v-for="(item, idx) in revealTarget.costs" :key="item.id">
                  <template v-if="idx">、</template>{{ item.name || item.id }}×{{ item.count }}
                </template>
              </b>
            </div>
            <p v-if="revealTarget.notice" class="rest-modal__note">{{ revealTarget.notice }}</p>
          </div>
          <div class="rest-modal__foot">
            <button type="button" class="btn btn--primary" @click="revealTarget = null">知道了</button>
          </div>
        </div>
      </div>
    </Teleport>
  </template>
</template>
