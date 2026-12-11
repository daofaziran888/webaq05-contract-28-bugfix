<template>
  <section class="page renewal-desk" data-testid="renewal-desk">
    <header class="page-head">
      <div>
        <h2>续约更正接续台</h2>
        <p class="page-desc">
          同一到期日「先核准不续约、再核准续约更正」的对账修复；找回当年已实际交付的旧通知与交接日期来件，
          按两条路线续办当年更正，并与下一周期独立的不续约严格隔离。
        </p>
        <nav class="rd-links">
          <RouterLink to="/expiry">到期提醒台账</RouterLink>
          <RouterLink to="/dispute">争议记录台账</RouterLink>
          <RouterLink to="/circulation">合同材料流转</RouterLink>
          <RouterLink to="/delivery-reader">交付件查验</RouterLink>
        </nav>
      </div>
      <div class="page-actions">
        <button class="btn" data-testid="renewal-reset" type="button" @click="resetCase">重置标准案情</button>
      </div>
    </header>

    <p v-if="message" class="rd-feedback" :class="messageOk ? 'ok' : 'bad'" role="status" data-testid="renewal-message">
      {{ message }}
    </p>

    <!-- 验收清单 -->
    <section class="rd-panel" aria-labelledby="accept-title" data-testid="renewal-acceptance">
      <h3 id="accept-title">
        办结验收清单
        <span class="rd-progress">{{ okCount }}/{{ acceptance.length }} 项成立</span>
      </h3>
      <ul class="rd-accept-grid">
        <li
          v-for="item in acceptance"
          :key="item.key"
          class="rd-accept-item"
          :data-testid="`accept-${item.key}`"
          :data-ok="String(item.ok)"
        >
          <span class="rd-dot" :class="item.ok ? 'ok' : 'wait'">{{ item.ok ? '✓' : '…' }}</span>
          <span>
            <strong>{{ item.label }}</strong>
            <small>{{ item.detail }}</small>
          </span>
        </li>
      </ul>
    </section>

    <!-- 周期与账号 -->
    <section class="rd-panel" aria-labelledby="cycle-title">
      <h3 id="cycle-title">合同周期与办理账号</h3>
      <div class="rd-cycle-grid">
        <article class="rd-cycle-card current" data-testid="cycle-current">
          <h4>当年周期 · 到期日 {{ c.currentDueDate }}</h4>
          <p>合同 {{ c.contractId }} · {{ c.counterparty }}</p>
          <p>
            当前有效结论：
            <span class="rd-badge ok">续约更正（新期限至 {{ c.newTermEnd }}）</span>
          </p>
          <p class="rd-muted">旧不续约核准 EXPI-HT041-2026-NO 已被同到期日 EXPI-HT041-2026-RENEW-CORR 取代。</p>
        </article>
        <article class="rd-cycle-card next" data-testid="cycle-next">
          <h4>下一周期 · 到期日 {{ c.nextDueDate }}</h4>
          <p>独立核准：<span class="rd-badge warn">不续约 EXPI-HT041-2028-NEXT-NO</span></p>
          <p class="rd-muted">独立办件窗口保持打开；当年旧回执、旧更正均不计入本周期。</p>
        </article>
      </div>

      <div class="rd-account-bar">
        <label class="rd-field">当前办理账号
          <select v-model="accountId" data-testid="renewal-account">
            <option v-for="account in accounts" :key="account.id" :value="account.id">
              {{ account.name }}（{{ account.role }}）
            </option>
          </select>
        </label>
        <button class="btn" data-testid="switch-duty" type="button" @click="accountId = 'duty-officer'">切换为当班值班</button>
        <button class="btn" data-testid="open-old-reminder" type="button" @click="openWindow('current')">用当前账号打开当年旧提醒</button>
        <button class="btn" data-testid="continue-same-dispute" type="button" @click="continueOld">用当年旧提醒继续同一原争议</button>
        <button class="btn" data-testid="open-next-reminder" type="button" @click="openWindow('next')">打开下一周期原提醒</button>
      </div>

      <div class="rd-window-list">
        <span v-for="window in c.windows" :key="`${window.account}-${window.cycle}`" class="rd-window-chip" :data-testid="`window-${window.account}-${window.cycle}`">
          {{ accountName(window.account) }} · {{ window.cycle === 'current' ? '当年旧提醒' : '下一周期提醒' }} · {{ fmtTime(window.openedAt) }}
        </span>
        <span v-if="!c.windows.length" class="rd-muted">尚未打开任何提醒窗口。</span>
      </div>

      <div class="rd-account-actions">
        <button class="btn primary" data-testid="submit-late-receipt-both" type="button" :disabled="busy" @click="submitBoth">
          两位接班员同时提交迟到真实回执（A/B）
        </button>
        <button class="btn" data-testid="submit-late-receipt-a" type="button" :disabled="busy" @click="submitReceiptAs('successor-a')">
          接班员A提交迟到真实回执
        </button>
        <button class="btn" data-testid="submit-late-receipt-b" type="button" :disabled="busy" @click="submitReceiptAs('successor-b')">
          接班员B提交迟到真实回执
        </button>
        <label class="rd-file">载入旧通知回执文件
          <input ref="oldReceiptInput" data-testid="old-receipt-file" type="file" accept="application/json,.json" @change="onOldReceiptFile" />
        </label>
      </div>
    </section>

    <!-- 工作台对账结果 -->
    <section class="rd-panel" aria-labelledby="sync-title">
      <h3 id="sync-title">到期提醒 / 争议台对账（与工作台同一台账）</h3>
      <div class="rd-actions-row">
        <button class="btn primary" data-testid="reconcile-disputes" type="button" @click="doReconcile">对账：更正争议列表显示</button>
        <button class="btn danger" data-testid="stale-submit-blocked" type="button" @click="doStaleSubmit">
          试把已失效的不续约正文生成并送审（应被拦截）
        </button>
      </div>
      <div class="table-scroll">
        <table class="data-table rd-table">
          <thead>
            <tr><th>到期提醒标识</th><th>到期日期</th><th>续约意向</th><th>状态</th></tr>
          </thead>
          <tbody>
            <tr v-for="row in scenarioExpiryRows" :key="`e-${row.id}`" :data-testid="`sync-expiry-${row.id}`">
              <td>{{ row['提醒标识'] }}</td>
              <td>{{ row['到期日期'] }}</td>
              <td>{{ row['续约意向'] }}</td>
              <td>{{ row.status }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div class="table-scroll">
        <table class="data-table rd-table">
          <thead>
            <tr><th>争议标识</th><th>当前状态</th><th>记录状态</th></tr>
          </thead>
          <tbody>
            <tr v-for="row in scenarioDisputeRows" :key="`d-${row.id}`" :data-testid="`sync-dispute-${row.id}`">
              <td>{{ row['争议标识'] }}</td>
              <td>{{ row['当前状态'] }}</td>
              <td>{{ row.status }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- 旧通知实件找回 -->
    <section class="rd-panel" aria-labelledby="old-title" data-testid="old-notice-panel">
      <h3 id="old-title">① 找回当年已交给对方的旧通知实件与交接日期来件</h3>
      <article class="rd-material" data-testid="old-notice-material">
        <header>
          <strong>{{ oldMaterial.title }}</strong>
          <span class="rd-ref">{{ oldMaterial.reference }}</span>
          <span class="rd-badge ok">已实际交付 {{ fmtTime(oldMaterial.issuedAt) }}</span>
          <span v-if="oldMaterial.acknowledgedAt" class="rd-badge ok">交付确认已补回 {{ fmtTime(oldMaterial.acknowledgedAt) }}</span>
          <span v-else class="rd-badge bad">交付确认曾丢失（争议台误显未交件）</span>
        </header>
        <ul class="rd-sections">
          <li v-for="section in oldMaterial.sections" :key="section.id">
            <span class="rd-section-id">{{ section.id }}</span>
            <span class="rd-section-text">{{ section.text }}</span>
            <span class="rd-badge" :class="sectionState(section).cls">{{ sectionState(section).text }}</span>
          </li>
        </ul>
        <div class="rd-actions-row">
          <button class="btn" data-testid="download-old-copy" type="button" @click="downloadMaterial(oldMaterial)">下载旧通知实件</button>
          <button class="btn danger" data-testid="resend-old-blocked" type="button" @click="doResendOld">尝试重发旧通知（应拒绝）</button>
        </div>
      </article>

      <div class="rd-incoming" data-testid="handover-incoming">
        <h4>交接日期来件（对方从该实件回传）</h4>
        <p v-for="item in c.incoming" :key="item.id">
          {{ item.id }} · {{ item.kind }} · 交接日期 <strong data-testid="handover-date">{{ item.handoverDate }}</strong>
          · 来件时间 {{ fmtTime(item.arrivedAt) }} · 来自 {{ item.from }}
          <span v-if="item.linkedReceiptSubmissionId" class="rd-badge ok">已关联回执 {{ item.linkedReceiptSubmissionId }}</span>
          <span v-else class="rd-badge wait">待真实回执补证关联</span>
        </p>
        <p v-if="c.recoveredHandover" class="rd-result ok" data-testid="recovered-handover">
          已接回：{{ c.recoveredHandover.reference }} 的交接日期 {{ c.recoveredHandover.handoverDate }}（{{ accountName(c.recoveredHandover.by) }} 于 {{ fmtTime(c.recoveredHandover.recoveredAt) }} 补证）
        </p>
      </div>

      <div class="rd-submissions">
        <h4>迟到回执提交记录（同一份真实回执按摘要幂等归并）</h4>
        <ul class="rd-event-list">
          <li v-for="sub in c.submissions" :key="sub.id" :data-testid="`receipt-sub-${sub.id}`">
            {{ sub.id }} · {{ accountName(sub.account) }} · {{ sub.reference }} · 回执时间 {{ fmtTime(sub.acknowledgedAt) }}
            <span v-if="sub.duplicateOf" class="rd-badge wait">重复提交，归并到 {{ sub.duplicateOf }}</span>
            <span v-else class="rd-badge ok">首份真实回执</span>
          </li>
          <li v-if="!c.submissions.length" class="rd-muted">还没有提交迟到回执。</li>
        </ul>
      </div>

      <article class="rd-material locked" data-testid="exit-material">
        <header>
          <strong>{{ exitMaterial.title }}</strong>
          <span class="rd-ref">{{ exitMaterial.reference }}</span>
          <span class="rd-badge wait">未发出 · 锁定</span>
        </header>
        <ul class="rd-sections">
          <li v-for="section in exitMaterial.sections" :key="section.id">
            <span class="rd-section-id">{{ section.id }}</span>
            <span class="rd-section-text">{{ section.text }}</span>
            <span class="rd-badge" :class="sectionState(section).cls">{{ sectionState(section).text }}</span>
          </li>
        </ul>
        <div class="rd-actions-row">
          <button class="btn danger" data-testid="issue-exit-blocked" type="button" @click="doIssueExit">尝试重新外发退出现场安排（应拒绝）</button>
        </div>
      </article>
    </section>

    <!-- 续约决定与新期限续审 -->
    <section class="rd-panel" aria-labelledby="term-title">
      <h3 id="term-title">② 续约决定与新期限续审（当班可核准）</h3>
      <div class="rd-review-bar" data-testid="new-term-review">
        <span>续审 {{ c.newTermReview.id }}：{{ c.newTermReview.label }}</span>
        <span class="rd-badge" :class="c.newTermReview.status === '已核准' ? 'ok' : 'warn'" data-testid="new-term-status">{{ c.newTermReview.status }}</span>
        <span v-if="c.newTermReview.approvedBy" class="rd-muted">核准人 {{ accountName(c.newTermReview.approvedBy) }} · {{ fmtTime(c.newTermReview.approvedAt) }}</span>
      </div>
      <div class="rd-actions-row">
        <button class="btn" data-testid="open-new-term-review" type="button" @click="doOpenReview">经办实际开出对应续审</button>
        <button class="btn primary" data-testid="approve-new-term" type="button" @click="doApprove">当班核准新期限</button>
        <button class="btn" data-testid="download-term-copy" type="button" :disabled="!termMaterial.issued" @click="downloadMaterial(termMaterial)">下载获准新期限实件</button>
      </div>
      <article class="rd-material" data-testid="new-term-material">
        <header>
          <strong>{{ termMaterial.title }}</strong>
          <span class="rd-ref">{{ termMaterial.reference }}</span>
          <span class="rd-badge" :class="termMaterial.approved ? 'ok' : 'bad'">{{ termMaterial.approved ? '已核准' : '待值班核准' }}</span>
          <span v-if="termMaterial.issued" class="rd-badge ok">已另出 {{ fmtTime(termMaterial.issuedAt) }}</span>
        </header>
        <ul class="rd-sections">
          <li v-for="section in termMaterial.sections" :key="section.id">
            <span class="rd-section-id">{{ section.id }}</span>
            <span class="rd-section-text">{{ section.text }}</span>
            <span class="rd-badge" :class="sectionState(section).cls">{{ sectionState(section).text }}</span>
          </li>
        </ul>
      </article>
    </section>

    <!-- 路线A -->
    <section class="rd-panel route-a" aria-labelledby="route-a-title" data-testid="route-a-panel">
      <h3 id="route-a-title">
        路线 A：当年原争议先公告续约决定 → 档案岗补验实收/接回回传 → 新期限另出
      </h3>
      <ol class="rd-steps">
        <li>
          <button class="btn primary" data-testid="announce-decision" type="button" @click="doAnnounce">公告续约决定（签发先出决定的版本）</button>
          <button class="btn" data-testid="download-decision-copy" type="button" :disabled="!decisionMaterial.issued" @click="downloadMaterial(decisionMaterial)">下载决定版本</button>
          <span v-if="c.decisionAnnouncedAt" class="rd-badge ok">已公告 {{ fmtTime(c.decisionAnnouncedAt) }}</span>
        </li>
        <li>
          <button class="btn primary" data-testid="archive-verify-recover" type="button" @click="doArchive">档案岗补验实收并接回交接日期来件</button>
          <span v-if="c.archiveVerified" class="rd-badge ok">档案岗已补验 {{ fmtTime(c.archiveVerified.at) }}</span>
        </li>
        <li>
          <button class="btn primary" data-testid="issue-separate-term" type="button" @click="doIssueSeparate">当班核准后把新期限另出实件</button>
          <span v-if="c.separateTermIssuedAt" class="rd-badge ok">期限实件已另出 {{ fmtTime(c.separateTermIssuedAt) }}</span>
        </li>
        <li>
          <button class="btn" data-testid="return-via-decision" type="button" @click="doReturnDecision">从决定版本尝试选择新期限回传</button>
          <span class="rd-muted">（未另出期限实件时必须被闸门拒绝）</span>
          <span v-if="c.termReturn?.gate === 'separate-term-required'" class="rd-badge ok" data-testid="return-decision-ok">
            已受理：{{ c.termReturn.targetReference }}
          </span>
        </li>
      </ol>
    </section>

    <!-- 路线B -->
    <section class="rd-panel route-b" aria-labelledby="route-b-title" data-testid="route-b-panel">
      <h3 id="route-b-title">
        路线 B：原经办先用实收凭据办清原次交接 → 当班把正式核准的新期限与续约决定合发
      </h3>
      <ol class="rd-steps">
        <li>
          <button class="btn primary" data-testid="handler-clear-handover" type="button" @click="doHandlerClear">原经办用实收凭据办清原次交接</button>
          <span v-if="c.oldHandoverCleared?.route === 'handler'" class="rd-badge ok">原次交接已办清 {{ fmtTime(c.oldHandoverCleared.at) }}</span>
        </li>
        <li>
          <button class="btn primary" data-testid="issue-combined" type="button" @click="doIssueCombined">当班合发：续约决定＋获准新期限（合件）</button>
          <button class="btn" data-testid="download-combined-copy" type="button" :disabled="!combinedMaterial.issued" @click="downloadMaterial(combinedMaterial)">下载合件</button>
          <span v-if="c.combinedIssuedAt" class="rd-badge ok">合件已签发 {{ fmtTime(c.combinedIssuedAt) }}</span>
        </li>
        <li>
          <button class="btn" data-testid="return-via-combined" type="button" @click="doReturnCombined">从合件直接回传获准期限</button>
          <span v-if="c.termReturn?.gate === 'combined-direct'" class="rd-badge ok" data-testid="return-combined-ok">
            已直接受理：{{ c.termReturn.targetReference }}
          </span>
        </li>
      </ol>
      <button class="btn primary" data-testid="complete-current" type="button" @click="doComplete">办结当年续约更正（按当前路线校验）</button>
      <span v-if="c.currentCompletedAt" class="rd-badge ok" data-testid="current-completed">当年更正已于 {{ fmtTime(c.currentCompletedAt) }} 办结</span>
    </section>

    <!-- 下一周期试办 -->
    <section class="rd-panel" aria-labelledby="next-title" data-testid="next-cycle-panel">
      <h3 id="next-title">③ 办完后用下一周期自己的原提醒试办（独立交付 · 只认自己实件回执）</h3>
      <article class="rd-material" data-testid="next-material">
        <header>
          <strong>{{ nextMaterial.title }}</strong>
          <span class="rd-ref">{{ nextMaterial.reference }}</span>
          <span class="rd-badge ok">独立核准</span>
          <span v-if="nextMaterial.issued" class="rd-badge ok">已实际交付 {{ fmtTime(nextMaterial.issuedAt) }}</span>
          <span v-else class="rd-badge wait">待试办交付</span>
        </header>
        <ul class="rd-sections">
          <li v-for="section in nextMaterial.sections" :key="section.id">
            <span class="rd-section-id">{{ section.id }}</span>
            <span class="rd-section-text">{{ section.text }}</span>
            <span class="rd-badge" :class="sectionState(section).cls">{{ sectionState(section).text }}</span>
          </li>
        </ul>
        <div class="rd-actions-row">
          <button class="btn primary" data-testid="deliver-next" type="button" @click="doDeliverNext">用下一周期原提醒试办：实际交付获准不续约</button>
          <button class="btn" data-testid="download-next-copy" type="button" :disabled="!nextMaterial.issued" @click="downloadMaterial(nextMaterial)">下载下一周期交付件</button>
          <button class="btn" data-testid="register-next-receipt-auto" type="button" :disabled="busy" @click="doNextReceiptAuto">生成并登记本实件回执</button>
          <label class="rd-file">载入下一周期回执文件
            <input data-testid="next-receipt-file" type="file" accept="application/json,.json" @change="onNextReceiptFile" />
          </label>
          <button class="btn danger" data-testid="old-receipt-vs-next" type="button" :disabled="busy" @click="checkOldReceiptOnNext">用当年旧回执核对下一周期（应拒绝）</button>
        </div>
        <p v-if="c.nextReceipt" class="rd-result ok" data-testid="next-receipt-ok">
          下一周期回执已核对：{{ c.nextReceipt.reference }} · 摘要一致 · {{ fmtTime(c.nextReceipt.acknowledgedAt) }}
        </p>
      </article>
    </section>

    <!-- 事件流水 -->
    <section class="rd-panel" aria-labelledby="events-title">
      <h3 id="events-title">办理流水（含被拦截的违规尝试）</h3>
      <ul class="rd-event-log" data-testid="renewal-events">
        <li v-for="(event, index) in [...c.events].reverse()" :key="`${event.at}-${index}`" :class="{ fail: !event.ok }" :data-testid="`event-${index}`">
          <span class="rd-event-time">{{ fmtTime(event.at) }}</span>
          <span class="rd-event-account">{{ event.account ? accountName(event.account) : '系统' }}</span>
          <span class="rd-event-action">{{ event.action }}</span>
          <span class="rd-event-detail">{{ event.detail }}</span>
        </li>
      </ul>
    </section>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'

import { listRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import { downloadCopy } from '@/domain/material-circulation'
import {
  ACCOUNTS,
  SCENARIO,
  CaseError,
  buildAcceptance,
  continueSameDispute,
  openReminderWindow,
  submitBothSuccessorReceipts,
  submitCanonicalLateReceipt,
  submitLateReceiptJson,
  archiveVerifyAndRecover,
  handlerClearOriginalHandover,
  openNewTermReview,
  approveNewTerm,
  announceRenewalDecision,
  issueSeparateNewTerm,
  issueCombinedRenewal,
  attemptNewTermReturn,
  completeCurrentCorrection,
  deliverNextCycleNonRenewal,
  submitCanonicalNextReceipt,
  verifyNextCycleReceiptJson,
  recordNextCycleReceipt,
  tryOldReceiptAgainstNext,
  attemptResendOldNotice,
  attemptIssueExitArrangement,
  submitStaleNonRenewalReview,
  loadRenewalCase,
  createCanonicalCase,
  materialToCopy,
  deliverableCopy,
  RENEWAL_CASE_STORAGE_KEY,
  type AccountId,
  type CaseMaterial,
  type CaseSection,
  type RenewalCase,
} from '@/domain/renewal-case'
import { bootstrapRenewalDesk, persistRenewalCase, syncScenarioEntries } from '@/domain/renewal-workbench-sync'

const accounts = ACCOUNTS
const c = ref<RenewalCase>(createCanonicalCase())
const accountId = ref<AccountId>('original-handler')
const message = ref('标准案情已就绪：当年旧通知实件已交付但确认丢失；续约更正已核准，新期限待当班审核；下一周期不续约独立核准。')
const messageOk = ref(true)
const busy = ref(false)
const storeTick = ref(0)
const oldReceiptInput = ref<HTMLInputElement | null>(null)

const acceptance = computed(() => buildAcceptance(c.value))
const okCount = computed(() => acceptance.value.filter((item) => item.ok).length)

const oldMaterial = computed(() => c.value.materials['old-nonrenewal-notice'])
const exitMaterial = computed(() => c.value.materials['exit-arrangement'])
const decisionMaterial = computed(() => c.value.materials['renewal-decision'])
const termMaterial = computed(() => c.value.materials['new-term'])
const combinedMaterial = computed(() => c.value.materials['combined-renewal'])
const nextMaterial = computed(() => c.value.materials['next-cycle-nonrenewal'])

const scenarioExpiryRows = computed<EntryRow[]>(() => {
  void storeTick.value
  return listRows('expiry').filter((row) => String(row['文档编号'] ?? '') === SCENARIO.contractId)
})
const scenarioDisputeRows = computed<EntryRow[]>(() => {
  void storeTick.value
  return listRows('dispute').filter((row) => String(row['文档编号'] ?? '') === SCENARIO.contractId)
})

function accountName(id: AccountId): string {
  return ACCOUNTS.find((account) => account.id === id)?.name ?? id
}

function fmtTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  return iso.replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC')
}

function sectionState(section: CaseSection): { text: string; cls: 'ok' | 'bad' | 'wait' | 'muted' } {
  if (section.withdrawn) return { text: '已撤下·不得交出', cls: 'bad' }
  if (!section.approved) return { text: '未核准·不得交出', cls: 'bad' }
  if (section.scope !== '对方可阅') return { text: '仅供经办', cls: 'muted' }
  return { text: '对方可阅·已核准', cls: 'ok' }
}

function setMessage(text: string, ok: boolean) {
  message.value = text
  messageOk.value = ok
}

function errorText(error: unknown): string {
  if (error instanceof CaseError) return error.message
  if (error instanceof Error) return error.message
  return '操作未能办理'
}

function refreshStore() {
  storeTick.value += 1
}

function persist() {
  try {
    persistRenewalCase(c.value)
  } catch {
    // 持久化失败时仍保留界面状态
  }
  refreshStore()
}

function runSync(action: () => unknown, success: string): boolean {
  let ok = true
  try {
    action()
    setMessage(success, true)
  } catch (error) {
    ok = false
    setMessage(errorText(error), false)
  } finally {
    persist()
  }
  return ok
}

async function runAsync(action: () => Promise<unknown>, success: string) {
  busy.value = true
  try {
    await action()
    setMessage(success, true)
  } catch (error) {
    setMessage(errorText(error), false)
  } finally {
    busy.value = false
    persist()
  }
}

function resetCase() {
  c.value = bootstrapRenewalDesk(localStorage)
  accountId.value = 'original-handler'
  refreshStore()
  setMessage('已重置为标准案情：可分别验证路线 A 与路线 B，以及下一周期独立试办。', true)
}

function onStorage(event: StorageEvent) {
  if (event.key === RENEWAL_CASE_STORAGE_KEY) {
    c.value = loadRenewalCase(localStorage)
    refreshStore()
  }
}

onMounted(() => {
  const existing = localStorage.getItem(RENEWAL_CASE_STORAGE_KEY)
  c.value = existing ? loadRenewalCase(localStorage) : bootstrapRenewalDesk(localStorage)
  refreshStore()
  window.addEventListener('storage', onStorage)
})

onUnmounted(() => window.removeEventListener('storage', onStorage))

function openWindow(cycle: 'current' | 'next', account: AccountId = accountId.value) {
  runSync(
    () => openReminderWindow(c.value, account, cycle),
    `已为「${accountName(account)}」打开${cycle === 'current' ? '当年旧提醒，继续同一原争议' : '下一周期自己的原提醒'}`,
  )
}

function continueOld() {
  runSync(() => continueSameDispute(c.value, accountId.value), `「${accountName(accountId.value)}」已通过各自打开的当年旧提醒接回同一原争议`)
}

async function submitBoth() {
  await runAsync(async () => {
    await submitBothSuccessorReceipts(c.value)
  }, '两位接班员的迟到真实回执已提交；第二份同一回执已幂等归并，A/B 两个当年旧提醒窗口均已打开。')
}

async function submitReceiptAs(account: AccountId) {
  await runAsync(
    () => submitCanonicalLateReceipt(c.value, account),
    `账号「${accountName(account)}」提交的迟到真实回执已通过旧通知实件摘要核对并补证`,
  )
}

async function onOldReceiptFile(event: Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  if (!file) return
  try {
    const text = await file.text()
    await runAsync(
      () => submitLateReceiptJson(c.value, accountId.value, text),
      `已以「${accountName(accountId.value)}」载入并核对旧通知回执文件`,
    )
  } finally {
    target.value = ''
    if (oldReceiptInput.value) oldReceiptInput.value.value = ''
  }
}

function doReconcile() {
  runSync(() => syncScenarioEntries(c.value), '对账完成：同一到期日的续约更正已生效，旧不续约争议撤回，争议列表与到期提醒一致。')
}

function doStaleSubmit() {
  runSync(() => submitStaleNonRenewalReview(c.value), '已失效不续约正文送审')
}

function doAnnounce() {
  runSync(() => announceRenewalDecision(c.value, accountId.value), '当年原争议已公告续约决定，决定版本已签发（先出决定的版本）。')
}

function doArchive() {
  runSync(() => archiveVerifyAndRecover(c.value), '档案岗已用迟到真实回执补验实收，并接回交接日期来件、恢复旧通知交付确认。')
}

function doHandlerClear() {
  runSync(() => handlerClearOriginalHandover(c.value), '原经办已凭实收凭据办清原次交接（旧通知不重发）。')
}

function doOpenReview() {
  runSync(() => openNewTermReview(c.value, accountId.value), '经办已实际开出续约新期限续审，等待当班核准。')
}

function doApprove() {
  runSync(() => approveNewTerm(c.value, accountId.value), '当班已核准续约新期限。')
}

function doIssueSeparate() {
  runSync(() => issueSeparateNewTerm(c.value, accountId.value), '获准的新期限已作为独立期限实件另出。')
}

function doIssueCombined() {
  runSync(() => issueCombinedRenewal(c.value, accountId.value), '续约决定与获准新期限已合发为一份合件。')
}

function doReturnDecision() {
  runSync(
    () => attemptNewTermReturn(c.value, SCENARIO.decisionReference, accountId.value),
    '决定版本上的新期限回传已受理（另发期限实件已存在）。',
  )
}

function doReturnCombined() {
  runSync(
    () => attemptNewTermReturn(c.value, SCENARIO.combinedReference, accountId.value),
    '合件携带获准期限，新期限回传已直接受理。',
  )
}

function doComplete() {
  runSync(() => completeCurrentCorrection(c.value), '当年续约更正已按所选路线办结。')
}

function doResendOld() {
  runSync(() => attemptResendOldNotice(c.value), '重发旧通知')
}

function doIssueExit() {
  runSync(() => attemptIssueExitArrangement(c.value), '外发退出安排')
}

function doDeliverNext() {
  runSync(() => deliverNextCycleNonRenewal(c.value, accountId.value), '下一周期那笔独立核准的不续约已实际交付（仅含获准、未撤下、对方可阅段落）。')
}

async function doNextReceiptAuto() {
  await runAsync(() => submitCanonicalNextReceipt(c.value), '已基于下一周期自己的实件生成并登记回执，摘要核对一致。')
}

async function onNextReceiptFile(event: Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  if (!file) return
  try {
    const text = await file.text()
    await runAsync(async () => {
      const receipt = await verifyNextCycleReceiptJson(c.value, text)
      recordNextCycleReceipt(c.value, receipt)
    }, '下一周期回执文件已与本周期实件核对并登记。')
  } finally {
    target.value = ''
  }
}

async function checkOldReceiptOnNext() {
  busy.value = true
  try {
    const result = await tryOldReceiptAgainstNext(c.value)
    persist()
    setMessage(result.message, result.rejected)
  } finally {
    busy.value = false
  }
}

function downloadMaterial(material: CaseMaterial) {
  try {
    const copy = material.issued ? deliverableCopy(material) : materialToCopy(material)
    downloadCopy(copy)
    setMessage(`已下载交付件 ${copy.reference}（仅含可交阅段落）。`, true)
  } catch (error) {
    setMessage(errorText(error), false)
  }
}
</script>

<style scoped>
.renewal-desk { max-width: 80rem; }
.rd-links { display: flex; flex-wrap: wrap; gap: .8rem; margin-top: .5rem; }
.rd-links a { font-size: 13px; color: #1f6feb; }
.rd-feedback { padding: .7rem 1rem; border-radius: .5rem; font-size: 13px; margin-block: .8rem; }
.rd-feedback.ok { background: #e8f5e9; color: #1b5e20; border: 1px solid #b7dfba; }
.rd-feedback.bad { background: #fce4ec; color: #b42318; border: 1px solid #f3b6c0; }
.rd-panel { margin-block: 1rem; padding: 1.1rem 1.2rem; border: 1px solid #d7dee8; border-radius: .6rem; background: #fff; }
.rd-panel h3 { margin: 0 0 .8rem; font-size: 15px; display: flex; align-items: center; gap: .7rem; flex-wrap: wrap; }
.rd-progress { font-size: 12px; font-weight: 500; color: #1f6feb; background: #eef4fc; border-radius: 999px; padding: 2px 10px; }
.rd-accept-grid { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(19rem, 1fr)); gap: .55rem; }
.rd-accept-item { display: flex; gap: .6rem; align-items: flex-start; padding: .55rem .7rem; background: #f6f8fa; border-radius: .45rem; border: 1px solid #e6ebf2; }
.rd-accept-item[data-ok='true'] { background: #f1f8f2; border-color: #cde8d2; }
.rd-accept-item strong { display: block; font-size: 13px; }
.rd-accept-item small { display: block; color: #64748b; font-size: 11.5px; margin-top: 2px; }
.rd-dot { flex: 0 0 auto; width: 20px; height: 20px; border-radius: 50%; display: inline-grid; place-items: center; font-size: 12px; color: #fff; }
.rd-dot.ok { background: #2e7d32; }
.rd-dot.wait { background: #94a3b8; }
.rd-cycle-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(18rem, 1fr)); gap: .8rem; margin-bottom: .9rem; }
.rd-cycle-card { border: 1px solid #d7dee8; border-radius: .5rem; padding: .8rem 1rem; background: #fafbfd; }
.rd-cycle-card.current { border-left: 4px solid #2e7d32; }
.rd-cycle-card.next { border-left: 4px solid #e65100; }
.rd-cycle-card h4 { margin: 0 0 .4rem; font-size: 14px; }
.rd-cycle-card p { margin: .25rem 0; font-size: 13px; }
.rd-muted { color: #64748b; font-size: 12px; }
.rd-account-bar { display: flex; flex-wrap: wrap; gap: .6rem; align-items: flex-end; margin-bottom: .7rem; }
.rd-field { display: grid; gap: .3rem; font-size: 12px; color: #64748b; }
.rd-field select { font: inherit; padding: .45rem .6rem; border: 1px solid #aab5c3; border-radius: .35rem; min-width: 15rem; }
.rd-window-list { display: flex; flex-wrap: wrap; gap: .4rem; margin-bottom: .8rem; }
.rd-window-chip { font-size: 12px; padding: 3px 10px; border-radius: 999px; background: #eef4fc; color: #1f4e9c; border: 1px solid #cdddf5; }
.rd-account-actions, .rd-actions-row { display: flex; flex-wrap: wrap; gap: .55rem; align-items: center; margin-block: .5rem; }
.rd-file { font-size: 12px; color: #64748b; display: inline-flex; align-items: center; gap: .4rem; }
.rd-file input { font-size: 12px; }
.btn.danger { border-color: #e0a3ab; color: #b42318; background: #fff7f8; }
.rd-table { margin-block: .5rem; }
.rd-material { border: 1px solid #e2e8f0; border-radius: .5rem; padding: .8rem 1rem; margin-block: .7rem; background: #fcfdff; }
.rd-material.locked { background: #fbf7f2; border-style: dashed; }
.rd-material header { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; margin-bottom: .5rem; }
.rd-ref { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: #475569; background: #eef2f7; padding: 2px 8px; border-radius: 4px; }
.rd-badge { font-size: 11.5px; padding: 2px 9px; border-radius: 999px; background: #e2e8f0; color: #334155; }
.rd-badge.ok { background: #e8f5e9; color: #2e7d32; }
.rd-badge.bad { background: #fce4ec; color: #c62828; }
.rd-badge.warn { background: #fff3e0; color: #e65100; }
.rd-badge.wait { background: #eef2f7; color: #475569; }
.rd-badge.muted { background: #f1f5f9; color: #64748b; }
.rd-sections { list-style: none; margin: .3rem 0; padding: 0; display: flex; flex-direction: column; gap: .4rem; }
.rd-sections li { display: grid; grid-template-columns: 9rem 1fr auto; gap: .7rem; align-items: baseline; padding: .45rem .6rem; background: #f6f8fa; border-radius: .4rem; font-size: 13px; }
.rd-section-id { font-family: ui-monospace, monospace; font-size: 11.5px; color: #1f6feb; word-break: break-all; }
.rd-section-text { white-space: pre-wrap; overflow-wrap: anywhere; }
.rd-incoming, .rd-submissions { margin-block: .7rem; padding: .7rem .9rem; background: #f8fafc; border-radius: .45rem; border: 1px solid #e6ebf2; }
.rd-incoming h4, .rd-submissions h4 { margin: 0 0 .4rem; font-size: 13px; }
.rd-incoming p { margin: .3rem 0; font-size: 13px; }
.rd-result { padding: .5rem .7rem; border-radius: .4rem; font-size: 13px; }
.rd-result.ok { background: #e8f5e9; color: #1b5e20; }
.rd-event-list, .rd-event-log { list-style: none; margin: 0; padding: 0; }
.rd-event-list li { font-size: 12.5px; padding: 3px 0; border-bottom: 1px dashed #e6ebf2; display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; }
.rd-review-bar { display: flex; flex-wrap: wrap; gap: .7rem; align-items: center; font-size: 13px; padding: .6rem .8rem; background: #f6f8fa; border-radius: .45rem; margin-bottom: .6rem; }
.rd-steps { list-style: none; margin: 0 0 .6rem; padding: 0; display: flex; flex-direction: column; gap: .65rem; }
.rd-steps li { display: flex; flex-wrap: wrap; gap: .6rem; align-items: center; font-size: 13px; }
.route-a { border-left: 4px solid #1f6feb; }
.route-b { border-left: 4px solid #7c3aed; }
.rd-event-log { max-height: 360px; overflow-y: auto; }
.rd-event-log li { display: grid; grid-template-columns: 7.5rem 9rem 11rem 1fr; gap: .6rem; padding: .4rem .5rem; border-bottom: 1px solid #f0f2f5; font-size: 12px; align-items: baseline; }
.rd-event-log li.fail { background: #fff5f5; }
.rd-event-time { color: #64748b; white-space: nowrap; font-family: ui-monospace, monospace; }
.rd-event-account { font-weight: 600; color: #1f4e9c; }
.rd-event-action { font-weight: 600; }
.rd-event-detail { color: #374151; }
@media (max-width: 900px) {
  .rd-sections li { grid-template-columns: 1fr; }
  .rd-event-log li { grid-template-columns: 1fr; }
}
</style>
