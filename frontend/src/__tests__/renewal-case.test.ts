// @ts-nocheck
/**
 * 续约更正接续台 —— 任务场景的领域级验收测试。
 *
 * 覆盖任务说明中的全部硬性规则：
 *  - 同一到期日「先核准不续约、再核准续约更正」后，争议对账以更正为准，
 *    旧不续约正文被拦截、重复触发幂等；
 *  - 路线 A：公告决定 → 双接班员迟到真实回执 → 档案补验接回交接日期 →
 *    当班核准新期限 → 新期限另出 → 决定版本回传等待闸门；
 *  - 路线 B：原经办凭实收清交接 → 当班核准 → 合件 → 合件直接回传；
 *  - 两位不同账号接班员重复提交同一真实回执按摘要幂等归并，各自打开旧提醒；
 *  - 旧通知不得重发、退出安排不得外发、旧回执不得算成下一周期实收；
 *  - 下一周期独立不续约可实际交付，交付件不含撤下/未准/仅供经办段落，
 *    且只接受自己实件的回执。
 */

import { describe, it, expect, beforeEach } from 'vitest'
import { saveRows, listRows } from '@/data/local-store'
import { loadDocket } from '@/domain/material-circulation'
import { verifyReceipt } from '@/domain/material-circulation'
import {
  reconcileExpiryDisputes,
  evaluateDisputeMaterial,
  pickExpiryForDisputeTrigger,
} from '@/domain/expiry-reconcile'
import { expiryTriggersDispute } from '@/domain/cross-module'
import {
  SCENARIO,
  CaseError,
  createCanonicalCase,
  memoryStorage,
  loadRenewalCase,
  saveRenewalCase,
  submitCanonicalLateReceipt,
  submitBothSuccessorReceipts,
  submitLateReceiptJson,
  buildCanonicalOldReceipt,
  openReminderWindow,
  continueSameDispute,
  archiveVerifyAndRecover,
  handlerClearOriginalHandover,
  approveNewTerm,
  openNewTermReview,
  announceRenewalDecision,
  issueSeparateNewTerm,
  issueCombinedRenewal,
  attemptNewTermReturn,
  completeCurrentCorrection,
  buildAcceptance,
  deliverNextCycleNonRenewal,
  submitCanonicalNextReceipt,
  verifyNextCycleReceiptJson,
  tryOldReceiptAgainstNext,
  attemptResendOldNotice,
  attemptIssueExitArrangement,
  submitStaleNonRenewalReview,
  materialToCopy,
  deliverableCopy,
} from '@/domain/renewal-case'
import { bootstrapRenewalDesk } from '@/domain/renewal-workbench-sync'

const T = '2026-12-11T06:00:00.000Z'

function expectCode(fn: () => unknown, code: string) {
  try {
    fn()
    throw new Error(`期望抛出 ${code}，但未抛出`)
  } catch (error) {
    expect(error).toBeInstanceOf(CaseError)
    expect((error as CaseError).code).toBe(code)
  }
}

async function expectAsyncCode(fn: () => Promise<unknown>, code: string) {
  try {
    await fn()
    throw new Error(`期望异步抛出 ${code}，但未抛出`)
  } catch (error) {
    expect(error).toBeInstanceOf(CaseError)
    expect((error as CaseError).code).toBe(code)
  }
}

function seedReconcileRows() {
  saveRows('expiry', [
    {
      id: SCENARIO.expiryNoId, status: '已核准', pending: false, abnormal: false,
      文档编号: SCENARIO.contractId, 到期日期: SCENARIO.currentDueDate, 续约意向: '不续约',
      提醒标识: 'EXPI-HT041-2026-NO', 经手律师: '周慎', 登记日期: '2026-11-10', 备注: '当年首次核准不续约',
    },
    {
      id: SCENARIO.expiryRenewId, status: '已核准', pending: false, abnormal: false,
      文档编号: SCENARIO.contractId, 到期日期: SCENARIO.currentDueDate,
      续约意向: `续约（续约更正：新期限至 ${SCENARIO.newTermEnd}）`,
      提醒标识: 'EXPI-HT041-2026-RENEW-CORR', 经手律师: '周慎', 登记日期: '2026-12-09',
      更正对象提醒标识: 'EXPI-HT041-2026-NO', 备注: '同一到期日的续约更正，取代旧不续约',
    },
    {
      id: SCENARIO.expiryNextNoId, status: '已核准', pending: false, abnormal: false,
      文档编号: SCENARIO.contractId, 到期日期: SCENARIO.nextDueDate, 续约意向: '不续约',
      提醒标识: 'EXPI-HT041-2028-NEXT-NO', 经手律师: '周慎', 登记日期: '2026-12-05',
      备注: '下一周期独立核准的不续约',
    },
  ])
  saveRows('dispute', [
    {
      id: SCENARIO.disputeOldId, status: '待审读', pending: true, abnormal: false,
      文档编号: SCENARIO.contractId,
      争议条款: `合同到期争议-${SCENARIO.contractId}`,
      当前状态: '续约意向为「不续约」，启动争议程序',
      争议标识: `expiry2dispute-${SCENARIO.expiryNoId}`,
      经手律师: '周慎', 登记日期: '2026-11-12',
      备注: `到期提醒#${SCENARIO.expiryNoId}续约意向否定，自动触发争议`,
    },
  ])
  saveRows('approval', [])
}

// ────────────────────────────────────────────────────────
// 1. 根因修复：周期对账
// ────────────────────────────────────────────────────────

describe('到期提醒 → 争议台 同一到期日更正对账', () => {
  beforeEach(() => {
    localStorage.clear()
    seedReconcileRows()
  })

  it('续约更正核准后，旧不续约争议被撤回并建立更正争议，列表不再显示不续约', () => {
    const report = reconcileExpiryDisputes()
    expect(report.withdrawnDisputeIds).toContain(SCENARIO.disputeOldId)

    const disputes = listRows('dispute')
    const oldDispute = disputes.find((d) => d.id === SCENARIO.disputeOldId)!
    expect(oldDispute.status).toBe('已撤回')
    expect(String(oldDispute['备注'])).toContain('续约更正')

    const correction = disputes.find((d) => String(d['争议标识']).startsWith('expiry-correction-'))
    expect(correction).toBeDefined()
    expect(correction!.status).toBe('待审读')
    expect(String(correction!['当前状态'])).toContain('续约更正已核准')
  })

  it('被取代的旧不续约提醒不能生成/送审材料，有效更正也不会生成不续约材料', () => {
    reconcileExpiryDisputes()
    const stale = evaluateDisputeMaterial({ expiryId: SCENARIO.expiryNoId })
    expect(stale.allowed).toBe(false)
    expect(stale.code).toBe('SUPERSEDED')
    expect(stale.message).toContain('取代')
    expect(stale.staleBody).toContain('不续约争议材料')

    const corrected = evaluateDisputeMaterial({ expiryId: SCENARIO.expiryRenewId })
    expect(corrected.allowed).toBe(false)
    expect(corrected.code).toBe('RENEWED')
  })

  it('对旧提醒重复触发争议被拦截且幂等，不产生重复争议单', () => {
    reconcileExpiryDisputes()
    const before = listRows('dispute').length
    const r1 = expiryTriggersDispute(SCENARIO.expiryNoId)
    expect(r1.triggered).toBe(false)
    expect(r1.message).toContain('取代')
    const r2 = expiryTriggersDispute(SCENARIO.expiryNoId)
    expect(r2.triggered).toBe(false)
    expect(listRows('dispute').length).toBe(before)
  })

  it('下一周期独立的不续约窗口保持有效，可正常触发且不被当年对账关闭', () => {
    reconcileExpiryDisputes()
    const picked = pickExpiryForDisputeTrigger(SCENARIO.contractId)
    expect(picked).not.toBeNull()
    expect(Number(picked!.expiry.id)).toBe(SCENARIO.expiryNextNoId)

    const nextEval = evaluateDisputeMaterial({ expiryId: SCENARIO.expiryNextNoId })
    expect(nextEval.allowed).toBe(true)
    expect(nextEval.code).toBe('OK_NEGATIVE')

    const result = expiryTriggersDispute(SCENARIO.expiryNextNoId)
    expect(result.triggered).toBe(true)
    expect(result.disputeId).toBeDefined()
    // 再触发一次复用同一争议
    const again = expiryTriggersDispute(SCENARIO.expiryNextNoId)
    expect(again.triggered).toBe(true)
    expect(again.disputeId).toBe(result.disputeId)
  })

  it('只有一条普通不续约提醒时，原有触发行为保持不变', () => {
    saveRows('expiry', [
      {
        id: 1, status: '已核准', pending: false, abnormal: false,
        文档编号: 'DOC-002', 到期日期: '2027-12-31', 续约意向: '不续约',
        提醒标识: 'EXPI-001', 经手律师: '张律师', 登记日期: '2026-12-01', 备注: '到期提醒',
      },
    ])
    saveRows('dispute', [])
    const result = expiryTriggersDispute(1)
    expect(result.triggered).toBe(true)
    expect(result.renewal_intent).toBe('不续约')
    const created = listRows('dispute').find((d) => d.id === result.disputeId)!
    expect(created['争议标识']).toBe('expiry2dispute-1')
  })
})

// ────────────────────────────────────────────────────────
// 2. 路线 A 全链路
// ────────────────────────────────────────────────────────

describe('路线A：公告决定 + 档案补验 + 新期限另出 + 决定版本回传闸门', () => {
  let c: ReturnType<typeof createCanonicalCase>

  beforeEach(() => {
    c = createCanonicalCase()
  })

  it('两位接班员提交同一份迟到真实回执：首份生效、第二份幂等归并，并各自打开旧提醒', async () => {
    const [a, b] = await submitBothSuccessorReceipts(c, T)
    expect(a.duplicate).toBe(false)
    expect(b.duplicate).toBe(true)
    expect(b.submission.duplicateOf).toBe(a.submission.id)
    expect(c.submissions).toHaveLength(2)
    expect(c.submissions.map((s) => s.account)).toEqual(['successor-a', 'successor-b'])
    expect(c.oldReceipt).not.toBeNull()
    expect(c.recoveredHandover?.handoverDate).toBe(SCENARIO.handoverDate)
    const incoming = c.incoming[0]
    expect(incoming.linkedReceiptSubmissionId).toBe(a.submission.id)

    const wa = c.windows.find((w) => w.account === 'successor-a' && w.cycle === 'current')
    const wb = c.windows.find((w) => w.account === 'successor-b' && w.cycle === 'current')
    expect(wa).toBeDefined()
    expect(wb).toBeDefined()

    const summary = continueSameDispute(c, 'successor-a', T)
    expect(summary.oldNoticeReference).toBe(SCENARIO.oldNoticeReference)
    expect(summary.handoverDate).toBe(SCENARIO.handoverDate)
    expect(summary.recovered).toBe(true)
  })

  it('回执摘要必须匹配旧通知实件，其它实件/篡改回执被拒绝', async () => {
    await submitCanonicalLateReceipt(c, 'successor-a', T)
    const fake = JSON.stringify({ reference: SCENARIO.oldNoticeReference, copyDigest: '0'.repeat(64), acknowledgedAt: SCENARIO.canonicalReceiptAckAt })
    await expectAsyncCode(() => submitLateReceiptJson(c, 'successor-b', fake, T), 'OLD_RECEIPT_MISMATCH')

    // 下一周期实件的回执不能用来补当年旧通知
    const nextCopy = deliverableCopy(c.materials['next-cycle-nonrenewal'])
    const nextReceipt = await (await import('@/domain/material-circulation')).makeReceipt(nextCopy)
    await expectAsyncCode(
      () => submitLateReceiptJson(c, 'successor-a', JSON.stringify(nextReceipt), T),
      'OLD_RECEIPT_MISMATCH',
    )
  })

  it('未取得真实回执前不能办结原次交接', () => {
    expectCode(() => archiveVerifyAndRecover(c, T), 'NO_REAL_RECEIPT')
    expectCode(() => handlerClearOriginalHandover(c, T), 'NO_REAL_RECEIPT')
  })

  it('完整路线A：回传闸门、角色核准、段落安全与下一周期隔离全部成立', async () => {
    await submitBothSuccessorReceipts(c, T)

    // 档案岗补验实收、接回交接日期
    archiveVerifyAndRecover(c, T)
    expect(c.archiveVerified?.by).toBe('archive-clerk')
    expect(c.oldHandoverCleared?.route).toBe('archive')

    // 公告续约决定（决定版本签发）
    const decision = announceRenewalDecision(c, 'original-handler', T)
    expect(decision.issued).toBe(true)
    expect(decision.issuedAt).toBe(T)

    // 闸门：另发期限实件之前，决定版本上的新期限回传必须被拒
    expectCode(() => attemptNewTermReturn(c, SCENARIO.decisionReference, 'successor-a', T), 'WAIT_SEPARATE_TERM')

    // 新期限核准有角色要求；经办可先开出续审
    openNewTermReview(c, 'original-handler', T)
    expectCode(() => approveNewTerm(c, 'successor-a', T), 'ROLE_REQUIRED')
    approveNewTerm(c, 'duty-officer', T)
    expect(c.newTermReview.status).toBe('已核准')
    expect(c.materials['new-term'].approved).toBe(true)

    // 新期限另出
    const term = issueSeparateNewTerm(c, 'duty-officer', T)
    expect(term.issued).toBe(true)
    expect(term.reference).toBe(SCENARIO.newTermReference)

    // 闸门通过后受理决定版本回传
    const ret = attemptNewTermReturn(c, SCENARIO.decisionReference, 'successor-b', T)
    expect(ret.gate).toBe('separate-term-required')
    expect(ret.targetReference).toBe(SCENARIO.newTermReference)
    // 幂等：再次回传不产生第二条
    expect(attemptNewTermReturn(c, SCENARIO.decisionReference, 'successor-a', T)).toBe(ret)

    // 旧通知不重发、时间戳不变；退出安排不外发；失效正文不送审
    const oldBefore = c.materials['old-nonrenewal-notice'].issuedAt
    expectCode(() => attemptResendOldNotice(c, T), 'OLD_NOTICE_ALREADY_DELIVERED')
    expect(c.materials['old-nonrenewal-notice'].issuedAt).toBe(oldBefore)
    expectCode(() => attemptIssueExitArrangement(c, T), 'EXIT_ARRANGEMENT_LOCKED')
    expect(c.materials['exit-arrangement'].issued).toBe(false)
    expectCode(() => submitStaleNonRenewalReview(c, T), 'STALE_BODY_BLOCKED')

    // 办结当年更正
    completeCurrentCorrection(c, T)
    expect(c.currentCompletedAt).toBe(T)

    // 下一周期试办：实际交付独立不续约，且只含获准段落
    const nextCopy = deliverNextCycleNonRenewal(c, 'original-handler', T)
    expect(nextCopy.reference).toBe(SCENARIO.nextReference)
    expect(nextCopy.sections.map((s) => s.id)).toEqual(['nx-notice'])
    expect(nextCopy.sections.every((s) => s.scope === '对方可阅')).toBe(true)

    // 下一周期回执只认自己实件
    const nextReceipt = await submitCanonicalNextReceipt(c, T)
    expect(nextReceipt.reference).toBe(SCENARIO.nextReference)
    const oldReceiptJson = JSON.stringify(await buildCanonicalOldReceipt())
    await expectAsyncCode(
      () => verifyNextCycleReceiptJson(c, oldReceiptJson),
      'NEXT_RECEIPT_MISMATCH',
    )
    const negative = await tryOldReceiptAgainstNext(c)
    expect(negative.rejected).toBe(true)

    const acceptance = buildAcceptance(c)
    const byKey = Object.fromEntries(acceptance.map((item) => [item.key, item]))
    for (const key of [
      'old-notice-recovered', 'handover-date-recovered', 'two-late-receipts', 'two-old-windows',
      'old-notice-not-resent', 'exit-not-sent', 'stale-blocked', 'route-a',
      'next-window-open', 'next-delivered', 'next-paragraph-safe', 'next-receipt-own',
    ]) {
      expect(byKey[key].ok, `${key} 应成立：${byKey[key].detail}`).toBe(true)
    }
    expect(byKey['route-b'].ok).toBe(false)
  })
})

// ────────────────────────────────────────────────────────
// 3. 路线 B 全链路
// ────────────────────────────────────────────────────────

describe('路线B：经办清交接 + 当班合发 + 合件直接回传', () => {
  let c: ReturnType<typeof createCanonicalCase>

  beforeEach(() => {
    c = createCanonicalCase()
  })

  it('合件可直接回传获准期限；未核准/非当班不能合发；决定版本在B路线不另发', async () => {
    await submitCanonicalLateReceipt(c, 'successor-a', T)
    await submitCanonicalLateReceipt(c, 'successor-b', T)

    // 原经办凭实收凭据办清原次交接
    handlerClearOriginalHandover(c, T)
    expect(c.oldHandoverCleared?.route).toBe('handler')
    expect(c.archiveVerified).toBeNull()

    openNewTermReview(c, 'original-handler', T)
    expectCode(() => approveNewTerm(c, 'original-handler', T), 'ROLE_REQUIRED')
    approveNewTerm(c, 'duty-officer', T)

    // 合发需要当班
    expectCode(() => issueCombinedRenewal(c, 'original-handler', T), 'ROLE_REQUIRED')
    const combined = issueCombinedRenewal(c, 'duty-officer', T)
    expect(combined.issued).toBe(true)
    expect(c.route).toBe('combined')
    const ids = combined.sections.map((s) => s.id)
    expect(ids).toContain('cb-decision-rd-decision')
    expect(ids).toContain('cb-term-nt-term')
    expect(combined.sections.every((s) => s.approved && !s.withdrawn && s.scope === '对方可阅')).toBe(true)
    expect(combined.sections.some((s) => s.text.includes(SCENARIO.newTermEnd))).toBe(true)

    // B 路线没有单独公告决定版本、也没有另发期限；从决定版本回传仍受闸门约束
    expectCode(() => attemptNewTermReturn(c, SCENARIO.decisionReference, 'successor-a', T), 'WAIT_SEPARATE_TERM')

    // 合件可直接回传
    const ret = attemptNewTermReturn(c, SCENARIO.combinedReference, 'successor-b', T)
    expect(ret.gate).toBe('combined-direct')
    expect(ret.targetReference).toBe(SCENARIO.combinedReference)

    completeCurrentCorrection(c, T)
    const acceptance = Object.fromEntries(buildAcceptance(c).map((item) => [item.key, item]))
    expect(acceptance['route-b'].ok).toBe(true)
    expect(acceptance['route-a'].ok).toBe(false)
    expect(acceptance['handover-date-recovered'].ok).toBe(true)

    // 下一周期试办与回执隔离
    const nextCopy = deliverNextCycleNonRenewal(c, 'original-handler', T)
    expect(nextCopy.sections.map((s) => s.id)).toEqual(['nx-notice'])
    await submitCanonicalNextReceipt(c, T)
    const negative = await tryOldReceiptAgainstNext(c)
    expect(negative.rejected).toBe(true)
    expect(buildAcceptance(c).find((i) => i.key === 'next-receipt-own')!.ok).toBe(true)
  })

  it('路线A办完后再补路线B动作不会产生第二条回传，已成立的A路线仍可办结', async () => {
    await submitBothSuccessorReceipts(c, T)
    archiveVerifyAndRecover(c, T)
    announceRenewalDecision(c, 'original-handler', T)
    approveNewTerm(c, 'duty-officer', T)
    issueSeparateNewTerm(c, 'duty-officer', T)
    const firstReturn = attemptNewTermReturn(c, SCENARIO.decisionReference, 'successor-a', T)
    expect(firstReturn.gate).toBe('separate-term-required')

    // 之后又尝试路线B的清交接与合件、合件回传
    handlerClearOriginalHandover(c, T)
    issueCombinedRenewal(c, 'duty-officer', T)
    const secondReturn = attemptNewTermReturn(c, SCENARIO.combinedReference, 'successor-b', T)
    expect(secondReturn).toBe(firstReturn) // 回传唯一且不被改写
    expect(c.termReturn?.gate).toBe('separate-term-required')

    completeCurrentCorrection(c, T)
    expect(c.currentCompletedAt).toBe(T)
    const acceptance = Object.fromEntries(buildAcceptance(c).map((item) => [item.key, item]))
    expect(acceptance['route-a'].ok).toBe(true)
  })
})

// ────────────────────────────────────────────────────────
// 4. 存储与工作台桥接
// ────────────────────────────────────────────────────────

describe('持久化与共享台账桥接', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('案情可通过注入 Storage 往返持久化', () => {
    const storage = memoryStorage()
    const c = createCanonicalCase()
    saveRenewalCase(storage, c)
    const loaded = loadRenewalCase(storage)
    expect(loaded.schema).toBe(1)
    expect(loaded.materials['old-nonrenewal-notice'].reference).toBe(SCENARIO.oldNoticeReference)
  })

  it('bootstrap 把案情写入到期/争议台账并把旧通知实件播种进材料流转 docket，回执口径互通', async () => {
    const c = bootstrapRenewalDesk(localStorage)

    const expiries = listRows('expiry')
    for (const marker of ['EXPI-HT041-2026-NO', 'EXPI-HT041-2026-RENEW-CORR', 'EXPI-HT041-2028-NEXT-NO']) {
      expect(expiries.some((row) => row['提醒标识'] === marker)).toBe(true)
    }
    const disputes = listRows('dispute')
    expect(disputes.some((d) => String(d['争议标识']).startsWith('expiry-correction-HT-041'))).toBe(true)
    const oldDispute = disputes.find((d) => d['争议标识'] === `expiry2dispute-${SCENARIO.expiryNoId}`)
    expect(oldDispute?.status).toBe('已撤回')

    // 流转台账中存在已签发的旧通知实件（无回执状态）
    const docket = loadDocket(localStorage)
    const delivery = docket.deliveries.find((d) => d.copy.reference === SCENARIO.oldNoticeReference)
    expect(delivery).toBeDefined()
    expect(delivery!.acknowledgedAt).toBeNull()
    expect(delivery!.copy.sections.map((s) => s.id)).toContain('nr-body')

    // 引擎确认的真实回执与 docket 内实件摘要互通（同一 SHA-256 口径）
    const receipt = await buildCanonicalOldReceipt()
    const verified = await verifyReceipt(JSON.stringify(receipt), delivery!.copy)
    expect(verified.copyDigest).toBe(receipt.copyDigest)

    // 旧回执登记进流转台账后，docket 也显示已核对
    c.oldReceipt = receipt
    const { mirrorOldReceiptToDocket } = await import('@/domain/renewal-workbench-sync')
    mirrorOldReceiptToDocket(c, localStorage)
    const docket2 = loadDocket(localStorage)
    const delivery2 = docket2.deliveries.find((d) => d.copy.reference === SCENARIO.oldNoticeReference)!
    expect(delivery2.receipt).toBeDefined()
    expect(delivery2.acknowledgedAt).toBe(receipt.acknowledgedAt)
  })
})
