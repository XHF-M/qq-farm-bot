<script setup lang="ts">
/**
 * study 分区（原 RestaurantPanel.vue 里 `<template v-if|v-else-if="activeTab === 'study'">` 整段搬出）。
 *
 * 纯搬移：模板一字未改，状态与动作全部来自父组件 provide 的 RestaurantPanelContext。
 */
import { inject } from 'vue'
import { RESTAURANT_PANEL_KEY } from '../panel-context'

const {
  activeDispatches,
  assetOk,
  busy,
  candidateTuition,
  confirmExpose,
  confirmStudyDispatch,
  dishIconUrl,
  dispatchMasteryText,
  dispatchProgressPercent,
  dispatchStatusText,
  durText,
  exposeTarget,
  exposeThresholdText,
  finishedDispatches,
  focusDispatchPanel,
  friendNameOf,
  initialOf,
  loadStudyFriends,
  openExposeConfirm,
  openStudyConfirm,
  pickStudyHost,
  refreshStudySilently,
  runAction,
  study,
  studyBarWidth,
  studyCandidates,
  studyCandidatesError,
  studyCandidatesLoading,
  studyDueHint,
  studyEndReasonText,
  studyFriends,
  studyFriendsError,
  studyFriendsLoading,
  studyHostGid,
  studyTarget,
  tabLoading,
  markAssetBroken,
} = inject(RESTAURANT_PANEL_KEY)!
</script>

<template>
  <div v-if="tabLoading" class="rest-state">
    <span class="rest-state__icon i-carbon-circle-dash is-spinning" aria-hidden="true" />
    <strong>读取偷学状态…</strong>
  </div>
  <template v-else>
    <div class="rest-study">
      <div class="rest-study__grid">
      <div class="rest-head">
        <div>
          <h1 class="rest-head__title">偷学</h1>
          <p class="rest-head__desc">到点先召回，再决定今天学哪道。学费按实际学习时长结算。</p>
        </div>
        <button type="button" class="btn btn--sm btn--ghost" :disabled="busy" @click="refreshStudySilently()">刷新</button>
      </div>

      <!-- 行动带：全页唯一的主指标位（到点可召回），段序不动但视觉权重给到这里 -->
      <div class="rest-rail">
        <div class="rest-rail__primary">
          <span class="rest-rail__metric" :class="{ 'is-zero': !Number(study?.recallingCount || 0) }">{{ study?.recallingCount || 0 }}</span>
          <span class="rest-rail__copy">
            <span class="rest-rail__label">到点可召回</span>
            <span class="rest-rail__sub">{{ studyDueHint }}</span>
          </span>
        </div>
        <div class="rest-rail__seg">
          <span class="rest-rail__count is-warn">待交学费 {{ study?.payableCount || 0 }}</span>
          <span class="rest-rail__count is-danger">对方达曝光阈值 {{ study?.exposableCount || 0 }}</span>
        </div>
        <div class="rest-rail__acts">
          <button type="button" class="btn btn--sm" @click="focusDispatchPanel()">去派学</button>
        </div>
      </div>

      <!-- 段一：派学（带学费的动作，放最上面） -->
      <section ref="dispatchPanelRef" class="rest-panel rest-panel--quiet">
        <div class="rest-panel__head">
          <div>
            <h2>派学</h2>
            <p class="rest-panel__sub">选好友 → 选菜 → 确认学费。学费上限在弹窗里写清，确认前不会扣</p>
          </div>
          <span class="rs-pill is-line">同菜系学费更低</span>
        </div>
        <div v-if="studyFriendsLoading" class="rest-state rest-state--inline">
          <span class="rest-state__icon i-carbon-circle-dash is-spinning" aria-hidden="true" />
          <strong>读取好友…</strong>
        </div>
        <div v-else class="rs-pills rest-study__friends">
          <button
            v-for="friend in studyFriends"
            :key="friend.gid"
            type="button"
            class="btn btn--sm"
            :class="{ 'is-picked': String(studyHostGid) === String(friend.gid) }"
            @click="pickStudyHost(friend.gid, friend.hostType)"
          >
            {{ friend.name || friend.gid }}
            <span v-if="friend.hostType === 1" class="rs-pill is-line">系统</span>
          </button>
          <button type="button" class="btn btn--sm btn--ghost" :disabled="studyFriendsLoading" @click="loadStudyFriends(true)">
            刷新好友
          </button>
        </div>
        <p v-if="studyFriendsError && !studyFriends.length" class="rest-empty">{{ studyFriendsError }}</p>

        <template v-if="studyHostGid">
          <div v-if="studyCandidatesLoading" class="rest-state rest-state--inline">
            <span class="rest-state__icon i-carbon-circle-dash is-spinning" aria-hidden="true" />
            <strong>读取可学的菜…</strong>
          </div>
          <p v-else-if="studyCandidatesError" class="rest-empty">{{ studyCandidatesError }}</p>
          <div v-else-if="studyCandidates.length" class="rest-table-wrap">
            <table class="rest-table">
              <thead>
                <tr>
                  <th>可学的菜</th>
                  <th>菜系</th>
                  <th class="is-num">当前熟练度</th>
                  <th class="is-num">可学到</th>
                  <th class="is-num">学费上限</th>
                  <th class="is-num">时长</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="candidate in studyCandidates" :key="candidate.dishId">
                  <td>
                    <div class="rest-table__name">
                      <span class="rest-slot__tile rest-slot__tile--sm" aria-hidden="true">
                        <img
                          v-if="assetOk(dishIconUrl(candidate.dishId))"
                          :src="dishIconUrl(candidate.dishId)"
                          alt=""
                          @error="markAssetBroken(dishIconUrl(candidate.dishId))"
                        >
                        <template v-else>{{ initialOf(candidate.dishName, '菜') }}</template>
                      </span>
                      <span>
                        <strong>{{ candidate.dishName || candidate.dishId }}</strong>
                        <span class="rest-table__sub">
                          <template v-if="candidate.dishUnlockLevel">菜品 Lv.{{ candidate.dishUnlockLevel }} 解锁</template>
                          <template v-if="candidate.savedCost && Number(candidate.savedCost.count) > 0">
                            <template v-if="candidate.dishUnlockLevel"> · </template>省下 {{ candidate.savedCost.count }} 金币自学成本
                          </template>
                        </span>
                      </span>
                    </div>
                  </td>
                  <td><span class="rs-pill" :class="candidate.isMyCuisine ? 'is-brand' : 'is-warn'">{{ candidate.isMyCuisine ? '同菜系' : '跨菜系' }}</span></td>
                  <td class="is-num">{{ candidate.totalProficiency }} / {{ candidate.proficiencyCap }}</td>
                  <td class="is-num">+{{ candidate.preview?.expectedProficiency || 0 }}</td>
                  <td class="is-num">{{ candidateTuition(candidate) }}</td>
                  <td class="is-num">{{ durText(Number(candidate.preview?.planStudySec || 0) * 1000) }}</td>
                  <td>
                    <button type="button" class="btn btn--sm" :disabled="busy" @click="openStudyConfirm(candidate)">派学</button>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p v-else class="rest-empty">这位好友没有可学的菜</p>
        </template>
        <p v-else class="rest-empty">点上方好友，查看他能教你的菜</p>
      </section>

      <!-- 段二：别人在学我 -->
      <section class="rest-panel">
        <div class="rest-panel__head">
          <div>
            <h2>别人在学我 {{ study?.learners?.length || 0 }}</h2>
            <p class="rest-panel__sub">学到曝光阈值后可以曝光，曝光会中断对方并保住自己的熟练度</p>
          </div>
          <span class="rs-pill is-danger">{{ study?.exposableCount || 0 }} 位达阈值</span>
        </div>
        <div v-if="study?.learners?.length" class="rest-table-wrap">
          <table class="rest-table">
            <thead>
              <tr>
                <th>我的菜品</th>
                <th>谁在学</th>
                <th class="rest-table__bar-col">进度</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="learner in study.learners" :key="learner.dispatchId" :class="{ 'is-hot': learner.canExpose }">
                <td>
                  <div class="rest-table__name">
                    <span class="rest-slot__tile rest-slot__tile--sm" aria-hidden="true">
                      <img
                        v-if="assetOk(dishIconUrl(learner.dishId))"
                        :src="dishIconUrl(learner.dishId)"
                        alt=""
                        @error="markAssetBroken(dishIconUrl(learner.dishId))"
                      >
                      <template v-else>{{ initialOf(learner.dishName, '菜') }}</template>
                    </span>
                    <span>
                      <strong>{{ learner.dishName || learner.dishId }}</strong>
                      <span class="rest-table__sub">
                        <template v-if="learner.dishUnlockLevel">菜品 Lv.{{ learner.dishUnlockLevel }} 解锁 · </template>待收学费 {{ learner.payableTuition?.count || 0 }}
                      </span>
                    </span>
                  </div>
                </td>
                <td>{{ learner.learnerName || learner.learnerGid }}</td>
                <td>
                  <div class="rs-bar" :class="{ 'is-warn': learner.canExpose }">
                    <i :style="{ width: `${studyBarWidth(learner.learnedSec, learner.planStudySec)}%` }" />
                  </div>
                  <span class="rest-table__sub">
                    {{ studyBarWidth(learner.learnedSec, learner.planStudySec) }}% · 阈值 {{ exposeThresholdText(learner) }}
                  </span>
                </td>
                <td>
                  <button
                    type="button"
                    class="btn btn--sm"
                    :disabled="busy || !learner.canExpose"
                    @click="openExposeConfirm(learner)"
                  >
                    {{ learner.canExpose ? '曝光' : '未达阈值' }}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="rest-empty">现在没人来偷学</p>
      </section>

      <!-- 段三：我在学（进行中 + 已到点待召回；已学过的单独放段四） -->
      <section class="rest-panel rest-panel--focus">
        <div class="rest-panel__head">
          <div>
            <h2>我在学 {{ activeDispatches.length }}</h2>
            <p class="rest-panel__sub">学满或到点后召回，召回时结算熟练度与学费；已结束的记录在下面的「已学过」</p>
          </div>
          <span v-if="study?.dailyTuition?.cap" class="rs-pill is-line">
            今日学费 {{ study.dailyTuition.earned?.count || 0 }} / {{ study.dailyTuition.cap.count }}
          </span>
        </div>
        <div v-if="activeDispatches.length" class="rest-table-wrap">
          <table class="rest-table">
            <thead>
              <tr>
                <th>菜品</th>
                <th>在哪学</th>
                <th class="rest-table__bar-col">进度</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="record in activeDispatches"
                :key="record.dispatchId"
                :class="{ 'is-hot': record.canRecall, 'is-due': record.canRecall }"
              >
                <td>
                  <div class="rest-table__name">
                    <span class="rest-slot__tile rest-slot__tile--sm" aria-hidden="true">
                      <img
                        v-if="assetOk(dishIconUrl(record.dishId))"
                        :src="dishIconUrl(record.dishId)"
                        alt=""
                        @error="markAssetBroken(dishIconUrl(record.dishId))"
                      >
                      <template v-else>{{ initialOf(record.dishName, '菜') }}</template>
                    </span>
                    <span>
                      <strong>{{ record.dishName || record.dishId }}</strong>
                      <span class="rest-table__sub">
                        <template v-if="record.dishUnlockLevel">菜品 Lv.{{ record.dishUnlockLevel }} 解锁 · </template>
                        {{ dispatchMasteryText(record) }}
                      </span>
                    </span>
                  </div>
                </td>
                <td>{{ friendNameOf(record.hostGid) || record.hostGid }}</td>
                <td>
                  <div class="rs-bar" :class="{ 'is-warn': record.canRecall }">
                    <i :style="{ width: `${dispatchProgressPercent(record)}%` }" />
                  </div>
                  <!-- 两列宽度下进度副文案只有约 112px（restaurant-panel.css 的 bar-col 128），
                       已学完待召回的行不能再带「· 学费 N」—— 多 4 个汉字就会把操作列顶出面板。
                       学费挪到交学费按钮的 title 上，信息不丢。 -->
                  <span class="rest-table__sub" :class="{ 'is-hot': record.canRecall }">
                    {{ dispatchProgressPercent(record) }}% · {{ dispatchStatusText(record) }}<template v-if="Number(record.state || 0) !== 2"> · 学费 {{ record.tuition?.count ?? '—' }}</template>
                  </span>
                </td>
                <td>
                  <div class="rest-todo__acts">
                    <button
                      type="button"
                      class="btn btn--sm"
                      :class="record.canRecall ? 'btn--primary' : ''"
                      :disabled="busy || !record.canRecall"
                      @click="runAction('/api/restaurant/study/recall', { dispatchId: record.dispatchId }, '已召回')"
                    >
                      {{ record.canRecall ? '召回' : (Number(record.state || 0) === 2 ? '待召回' : '进行中') }}
                    </button>
                    <button
                      v-if="Number(record.pendingProficiency) > 0 || Number(record.tuition?.count || 0) > 0"
                      type="button"
                      class="btn btn--sm"
                      :disabled="busy || Number(record.pendingProficiency) <= 0"
                      :title="`学费 ${record.tuition?.count ?? '—'}`"
                      @click="runAction('/api/restaurant/study/tuition', { dispatchId: record.dispatchId }, '学费已交')"
                    >
                      交学费
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="rest-empty">当前没有在学的菜</p>
      </section>

      <!-- 段四：已经学过（已召回 / 已中断，只读历史） -->
      <section class="rest-panel rest-panel--history">
        <div class="rest-panel__head">
          <div>
            <h2>已经学过 {{ finishedDispatches.length }}</h2>
            <p class="rest-panel__sub">已召回或已中断的偷学记录，只记结果，不能再召回</p>
          </div>
          <span v-if="finishedDispatches.length" class="rs-pill is-line">历史记录</span>
        </div>
        <div v-if="finishedDispatches.length" class="rest-table-wrap rest-table-wrap--scroll">
          <table class="rest-table rest-table--history">
            <thead>
              <tr>
                <th>菜品</th>
                <th>在哪学</th>
                <th class="rest-table__bar-col">学了多久</th>
                <th>结果</th>
                <th class="is-num">熟练度</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="record in finishedDispatches" :key="record.dispatchId">
                <td>
                  <div class="rest-table__name">
                    <span class="rest-slot__tile rest-slot__tile--sm" aria-hidden="true">
                      <img
                        v-if="assetOk(dishIconUrl(record.dishId))"
                        :src="dishIconUrl(record.dishId)"
                        alt=""
                        @error="markAssetBroken(dishIconUrl(record.dishId))"
                      >
                      <template v-else>{{ initialOf(record.dishName, '菜') }}</template>
                    </span>
                    <span>
                      <strong>{{ record.dishName || record.dishId }}</strong>
                      <span class="rest-table__sub">
                        <template v-if="record.dishUnlockLevel">菜品 Lv.{{ record.dishUnlockLevel }} 解锁 · </template>
                        <template v-if="Number(record.tuition?.count || 0) > 0">学费 {{ record.tuition?.count }}</template>
                      </span>
                    </span>
                  </div>
                </td>
                <td>{{ friendNameOf(record.hostGid) || record.hostGid }}</td>
                <td>
                  <div class="rs-bar">
                    <i :style="{ width: `${studyBarWidth(record.learnedSec, record.planStudySec)}%` }" />
                  </div>
                  <span class="rest-table__sub">
                    {{ durText(Number(record.learnedSec || 0) * 1000) }} / {{ durText(Number(record.planStudySec || 0) * 1000) }} · {{ studyBarWidth(record.learnedSec, record.planStudySec) }}%
                  </span>
                </td>
                <td><span class="rs-pill is-line">{{ studyEndReasonText(record.endReason) }}</span></td>
                <td class="is-num">
                  <template v-if="Number(record.pendingProficiency) > 0">待结算 +{{ record.pendingProficiency }}</template>
                  <template v-else>+{{ record.gainedProficiency || 0 }}</template>
                </td>
                <td>
                  <button
                    v-if="Number(record.pendingProficiency) > 0"
                    type="button"
                    class="btn btn--sm"
                    :disabled="busy"
                    @click="runAction('/api/restaurant/study/tuition', { dispatchId: record.dispatchId }, '学费已交')"
                  >
                    交学费
                  </button>
                  <span v-else class="rest-table__sub">已完成</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="rest-empty">还没有学完的记录</p>
      </section>

      </div>
    </div>

    <!-- 派学确认 -->
    <Teleport to="body">
      <div v-if="studyTarget" class="rest-modal" role="dialog" aria-label="派学确认" @click.self="studyTarget = null">
        <div class="rest-modal__panel">
          <div class="rest-modal__head">
            <h3>派学 · {{ studyTarget.dishName || studyTarget.dishId }}</h3>
            <button type="button" class="rest-modal__close" aria-label="关闭" @click="studyTarget = null">×</button>
          </div>
          <div class="rest-modal__body">
            <div class="rest-modal__row"><span>去哪学</span><b>{{ friendNameOf(studyHostGid) || studyHostGid }}</b></div>
            <div class="rest-modal__row"><span>学费上限</span><b>{{ candidateTuition(studyTarget) }} 金币</b></div>
            <div class="rest-modal__row"><span>可学到</span><b>+{{ studyTarget.preview?.expectedProficiency || 0 }} 熟练度</b></div>
            <div class="rest-modal__row"><span>时长</span><b>{{ durText(Number(studyTarget.preview?.planStudySec || 0) * 1000) }}</b></div>
            <p class="rest-modal__note">学费按实际学习时长结算，提前召回只付已学部分。扣的是美食金币，不是爆单积分。</p>
          </div>
          <div class="rest-modal__foot">
            <button type="button" class="btn" @click="studyTarget = null">取消</button>
            <button type="button" class="btn btn--primary" :disabled="busy" @click="confirmStudyDispatch">确认派学</button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- 曝光确认 -->
    <Teleport to="body">
      <div v-if="exposeTarget" class="rest-modal" role="dialog" aria-label="曝光确认" @click.self="exposeTarget = null">
        <div class="rest-modal__panel">
          <div class="rest-modal__head">
            <h3>曝光 · {{ exposeTarget.dishName || exposeTarget.dishId }}</h3>
            <button type="button" class="rest-modal__close" aria-label="关闭" @click="exposeTarget = null">×</button>
          </div>
          <div class="rest-modal__body">
            <div class="rest-modal__row"><span>谁在学</span><b>{{ exposeTarget.learnerName || exposeTarget.learnerGid }}</b></div>
            <div class="rest-modal__row"><span>对方进度</span><b>{{ studyBarWidth(exposeTarget.learnedSec, exposeTarget.planStudySec) }}%（阈值 {{ exposeThresholdText(exposeTarget) }}）</b></div>
            <div class="rest-modal__row"><span>结果</span><b>对方学习中断</b></div>
            <p class="rest-modal__note">曝光不花金币，但每天有次数上限。对方可能是现实好友，曝光前先想一下。</p>
          </div>
          <div class="rest-modal__foot">
            <button type="button" class="btn" @click="exposeTarget = null">取消</button>
            <button type="button" class="btn btn--primary" :disabled="busy" @click="confirmExpose">曝光</button>
          </div>
        </div>
      </div>
    </Teleport>
  </template>
</template>
