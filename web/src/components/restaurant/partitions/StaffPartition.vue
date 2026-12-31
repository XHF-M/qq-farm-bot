<script setup lang="ts">
/**
 * staff 分区（原 RestaurantPanel.vue 里 `<template v-if|v-else-if="activeTab === 'staff'">` 整段搬出）。
 *
 * 纯搬移：模板一字未改，状态与动作全部来自父组件 provide 的 RestaurantPanelContext。
 */
import { inject } from 'vue'
import { HIRE_HOURS_OPTIONS, HIRE_ROLE_LABELS, HIRE_ROLE_OPTIONS } from '@/utils/restaurant-hire.mjs'
import { RESTAURANT_PANEL_KEY } from '../panel-context'

const {
  avatarOk,
  busy,
  canHireCandidate,
  candidateBuffsText,
  candidateJobLabel,
  candidateResting,
  candidateRowKey,
  candidateSourceLabel,
  candidateTierLabel,
  changeStaffJob,
  confirmHire,
  endAtText,
  hireCostFor,
  hireCostText,
  hireTierLabelFor,
  hireCandidateHint,
  hireDurationHours,
  hireJob,
  hireTarget,
  initialOf,
  openHire,
  rebalanceStaffJobs,
  runAction,
  staff,
  staffLimitText,
  staffVacancyText,
  tabLoading,
  markAvatarBroken,
  setHireDuration,
} = inject(RESTAURANT_PANEL_KEY)!

/** 在岗员工可调的目标岗位（排除当前岗位）。 */
function otherRoles(job: number | string) {
  const current = Number(job || 0)
  return HIRE_ROLE_OPTIONS.filter(role => role !== current)
}
</script>

<template>
  <div v-if="tabLoading" class="rest-state">
    <span class="rest-state__icon i-carbon-circle-dash is-spinning" aria-hidden="true" />
    <strong>读取雇员…</strong>
  </div>
  <template v-else-if="staff">
    <div class="rest-head">
      <div>
        <h1 class="rest-head__title">雇员</h1>
        <p class="rest-head__desc">在岗 {{ staff.staffs.length }} / {{ staffLimitText(staff.limit) }}。工资不领不能调岗，招人前先看岗位空缺。</p>
      </div>
      <div class="rs-pills">
        <span class="rs-pill" :class="Number(staff.overview?.unclaimedWage || 0) > 0 ? 'is-warn' : 'is-line'">
          {{ Number(staff.overview?.unclaimedWage || 0) > 0 ? `待领工资 ${staff.overview?.unclaimedWage}` : '暂无待领工资' }}
        </span>
        <button
          type="button"
          class="btn btn--sm btn--primary"
          :disabled="busy || Number(staff.overview?.unclaimedWage || 0) <= 0"
          :title="Number(staff.overview?.unclaimedWage || 0) <= 0 ? '工资未到结算点或已领取，暂不可领' : ''"
          @click="runAction('/api/restaurant/wage/claim', {}, '工资已领取')"
        >
          领全部工资
        </button>
      </div>
    </div>

    <dl class="rs-strip">
      <div><dt>在岗</dt><dd>{{ staff.staffs.length }}<small>/ {{ staffLimitText(staff.limit) }}</small></dd></div>
      <div><dt>应付工资</dt><dd>{{ staff.overview?.totalWage || 0 }}<small>金币</small></dd></div>
      <div><dt>待领工资</dt><dd class="is-warn">{{ staff.overview?.unclaimedWage || 0 }}</dd></div>
      <div>
        <dt>岗位空缺</dt>
        <dd>
          {{ staffVacancyText(staff.limit, staff.staffs.length) }}<small v-if="Number(staff.limit || 0) > 0">个</small>
        </dd>
      </div>
    </dl>

    <section class="rest-panel">
      <div class="rest-panel__head">
        <div>
          <h2>在岗</h2>
          <p class="rest-panel__sub">任期到了会自动离岗，续约要重新招聘</p>
        </div>
        <div class="rs-pills">
          <button
            type="button"
            class="btn btn--sm"
            :disabled="busy || !staff.staffs.length"
            title="按当前灶台数量把在岗员工调到合适岗位（厨师=灶台数，保安 1 人，其余服务员）"
            @click="rebalanceStaffJobs"
          >
            按灶台配比调岗
          </button>
          <span class="rs-pill is-line">{{ staff.staffs.length }} 人在岗</span>
        </div>
      </div>
      <div v-if="staff.staffs.length" class="rest-table-wrap">
        <table class="rest-table">
          <thead>
            <tr>
              <th>雇员</th>
              <th>岗位</th>
              <th class="is-num">任期至</th>
              <th>加成</th>
              <th>状态</th>
              <th>调岗</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="member in staff.staffs" :key="member.employmentId || member.staffId">
              <td>
                <div class="rest-table__name">
                  <span class="row__avatar" aria-hidden="true">
                    <img v-if="avatarOk(member.avatarUrl)" :src="member.avatarUrl" alt="" @error="markAvatarBroken(member.avatarUrl)">
                    <span v-else>{{ initialOf(member.name, '员') }}</span>
                  </span>
                  <span>
                    <strong>{{ member.name || member.staffId }}</strong>
                    <span class="rest-table__sub">{{ member.jobName }}</span>
                  </span>
                </div>
              </td>
              <td>{{ member.jobName }}</td>
              <td class="is-num">{{ endAtText(member.endAt) }}</td>
              <td>
                <div class="rs-pills">
                  <span v-for="b in member.buffs" :key="b.cfgId" class="rs-pill is-brand" :title="b.desc">{{ b.name }}</span>
                  <span v-if="!member.buffs.length" class="rs-pill is-line">无 Buff</span>
                </div>
              </td>
              <td><span class="rs-pill" :class="member.canChangeJob ? 'is-warn' : 'is-line'">{{ member.canChangeJob ? '可调岗' : '在岗' }}</span></td>
              <td>
                <span v-if="member.canChangeJob" class="rest-stepper">
                  <button
                    v-for="role in otherRoles(member.job)"
                    :key="role"
                    type="button"
                    class="btn btn--sm"
                    :disabled="busy"
                    :title="`把 ${member.name || member.staffId} 调为${HIRE_ROLE_LABELS[role]}`"
                    @click="changeStaffJob(member, role)"
                  >
                    调为{{ HIRE_ROLE_LABELS[role] }}
                  </button>
                </span>
                <span v-else class="rs-pill is-line">—</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else class="rest-empty">还没有雇员</p>
    </section>

    <section class="rest-panel">
      <div class="rest-panel__head">
        <div>
          <h2>候选雇员 {{ staff.candidates.length }}</h2>
          <p class="rest-panel__sub">刷新人选要在游戏内完成；雇用在右侧直接发 HireStaff，会按服务端扣费</p>
        </div>
        <span class="rs-pill is-line">占在岗名额</span>
      </div>
      <div v-if="staff.candidates.length" class="rest-table-wrap">
        <table class="rest-table">
          <thead>
            <tr>
              <th>候选人</th>
              <th>岗位</th>
              <th>档位</th>
              <th class="is-num">雇佣代价</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="candidate in staff.candidates" :key="candidateRowKey(candidate)">
              <td>
                <div class="rest-table__name">
                  <span class="rest-slot__tile rest-slot__tile--sm" aria-hidden="true">
                    <img v-if="avatarOk(candidate.avatarUrl || '')" :src="candidate.avatarUrl" alt="" @error="markAvatarBroken(candidate.avatarUrl || '')">
                    <template v-else>{{ initialOf(candidate.name, '聘') }}</template>
                  </span>
                  <strong>{{ candidate.name || candidate.staffId }}</strong>
                  <span class="rs-pill" :class="Number(candidate.source) === 2 ? 'is-brand' : 'is-line'">
                    {{ candidateSourceLabel(candidate) }}
                  </span>
                </div>
                <span v-if="candidateBuffsText(candidate)" class="rest-setting__hint">特长：{{ candidateBuffsText(candidate) }}</span>
                <span v-if="candidateResting(candidate)" class="rs-pill is-warn">休息中</span>
                <span v-if="candidate.employerShop" class="rs-pill is-warn">已在别家店里上班</span>
              </td>
              <td>{{ candidateJobLabel(candidate) }}</td>
              <td><span class="rs-pill" :class="candidateTierLabel(candidate) === '未知档位' ? 'is-line' : 'is-brand'">{{ candidateTierLabel(candidate) }}</span></td>
              <td class="is-num">{{ hireCostText(candidate.hireCost) }}</td>
              <td>
                <button
                  type="button"
                  class="btn btn--sm btn--primary"
                  :disabled="busy || !canHireCandidate(candidate)"
                  :title="hireCandidateHint(candidate)"
                  @click="openHire(candidate)"
                >
                  雇用
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else class="rest-empty">暂无候选（招聘刷新人选要回游戏操作）</p>
    </section>

    <!-- 雇用确认 -->
    <Teleport to="body">
      <div v-if="hireTarget" class="rest-modal" role="dialog" aria-label="雇用确认" @click.self="hireTarget = null">
        <div class="rest-modal__panel">
          <div class="rest-modal__head">
            <h3>雇用 · {{ hireTarget.name || hireTarget.staffId }}</h3>
            <button type="button" class="rest-modal__close" aria-label="关闭" @click="hireTarget = null">×</button>
          </div>
          <div class="rest-modal__body">
            <div class="rest-modal__row"><span>来源</span><b>{{ candidateSourceLabel(hireTarget) }}</b></div>
            <div class="rest-modal__row"><span>默认岗位</span><b>{{ candidateJobLabel(hireTarget) }}</b></div>
            <!-- working_job 只是候选默认岗位（系统 NPC 也给值），游戏里雇用时可自由改工种，
                 所以选择器常驻，不再只在 job=0 时出现。 -->
            <div class="rest-modal__row">
              <span>雇用岗位</span>
              <span class="rest-stepper">
                <button
                  v-for="role in HIRE_ROLE_OPTIONS"
                  :key="role"
                  type="button"
                  class="btn btn--sm"
                  :class="{ 'btn--primary': hireJob === role }"
                  :aria-pressed="hireJob === role"
                  @click="hireJob = role"
                >
                  {{ HIRE_ROLE_LABELS[role] }}
                </button>
              </span>
            </div>
            <div v-if="candidateBuffsText(hireTarget)" class="rest-modal__row">
              <span>特长</span><b>{{ candidateBuffsText(hireTarget) }}</b>
            </div>
            <div class="rest-modal__row">
              <span>雇佣时长</span>
              <span class="rest-stepper">
                <button
                  v-for="hours in HIRE_HOURS_OPTIONS"
                  :key="hours"
                  type="button"
                  class="btn btn--sm"
                  :class="{ 'btn--primary': hireDurationHours === hours }"
                  :aria-pressed="hireDurationHours === hours"
                  @click="setHireDuration(hours)"
                >
                  {{ hours }} 小时
                </button>
              </span>
            </div>
            <div class="rest-modal__row"><span>档位</span><b>{{ hireTierLabelFor(hireTarget) }}</b></div>
            <div class="rest-modal__row">
              <span>雇佣代价</span>
              <b>{{ hireCostFor(hireTarget) ? hireCostText(hireCostFor(hireTarget)) : '—' }}</b>
            </div>
            <div v-if="(hireTarget.hireCosts?.length || 0) > 1" class="rest-modal__row">
              <span>各档报价</span>
              <b>{{ hireTarget.hireCosts!.map(tier => `${Math.round(Number(tier.hireSec || 0) / 3600) || tier.tierName || `档位 ${tier.tierId}`} 小时 ${hireCostText({ itemId: tier.itemId, count: tier.count })}`).join(' · ') }}</b>
            </div>
            <p class="rest-modal__note">
              雇用会按所选时长的档位扣费并占用在岗名额，下单后以服务端回包为准。
              <template v-if="Number(hireTarget.source) === 2">好友雇佣（source=2）按 gid 认人、无需员工编号。</template>
            </p>
          </div>
          <div class="rest-modal__foot">
            <button type="button" class="btn" @click="hireTarget = null">取消</button>
            <button type="button" class="btn btn--primary" :disabled="busy" @click="confirmHire">确认雇用</button>
          </div>
        </div>
      </div>
    </Teleport>
  </template>
</template>
