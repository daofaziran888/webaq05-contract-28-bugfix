/**
 * 到期续约更正 · 原争议接续引擎（当年周期 vs 下一周期严格隔离）。
 *
 * 案情（标准案情）：
 *  - 合同 HT-041（北岭设备合作方）当年周期到期日 2026-12-31。
 *  - 当年曾有一份「不续约通知」获准并实际交付对方（旧通知实件 R-2026-NO-NOTICE），
 *    对方从该实件回传了交接日期 2026-11-22 的来件；原办件提交超时，交付后的
 *    确认丢失，争议台误显「未交件」。
 *  - 「退出现场安排」是另一份尚未发出的材料，本次流程不得重发/外发。
 *  - 经办已核准同一到期日的续约更正（新期限至 2027-12-31），续审已开出、待当班核准。
 *  - 同一合同下一周期（到期日 2028-12-31）已有一笔独立核准的不续约，其办件窗口
 *    与当年旧提醒互不串件，最后仍要能实际交付并只认自己实件的回执。
 *
 * 两条办结路线：
 *  A（档案岗）：公告续约决定 → 档案岗用迟到真实回执补验实收、接回交接日期来件
 *              → 当班核准新期限 → 新期限另出实件 → 决定版本上的「选择新期限回传」
 *                必须等到另发期限实件后才受理。
 *  B（原经办+当班）：原经办先用实收凭据办清原次交接 → 当班核准新期限
 *              → 续约决定与获准新期限合发（合件）→ 可直接从合件回传获准期限。
 *
 * 两位接班员（账号 A/B）可各自提交同一份迟到真实回执、各自打开当年旧提醒继续
 * 同一原争议；重复提交按同一实件回执幂等归并。
 */

import { makeReceipt, verifyReceipt } from './material-circulation'
import type { Copy, Format, Receipt, Scope } from './material-circulation'

export const RENEWAL_CASE_STORAGE_KEY = 'contract-review-desk:renewal-case:v1'

export const SCENARIO = {
  contractId: 'HT-041',
  counterparty: '北岭设备合作方',
  currentDueDate: '2026-12-31',
  newTermEnd: '2027-12-31',
  nextDueDate: '2028-12-31',
  oldNoticeReference: 'HT-041/R-2026-NO-NOTICE',
  oldNoticeIssuedAt: '2026-11-18T02:00:00.000Z',
  handoverDate: '2026-11-22',
  handoverIncomingAt: '2026-11-22T08:40:00.000Z',
  canonicalReceiptAckAt: '2026-11-22T10:05:00.000Z',
  decisionReference: 'HT-041/R-2026-RENEW-DECISION',
  newTermReference: 'HT-041/R-2027-NEW-TERM',
  combinedReference: 'HT-041/R-2026-RENEW-COMBINED',
  nextReference: 'HT-041/R-2028-NEXT-NO',
  exitReference: 'HT-041/R-2026-EXIT-PLAN',
  expiryNoId: 901,
  expiryRenewId: 902,
  expiryNextNoId: 903,
  approvalNewTermId: 901,
  disputeOldId: 901,
} as const

export type AccountId =
  | 'original-handler'
  | 'duty-officer'
  | 'archive-clerk'
  | 'successor-a'
  | 'successor-b'

export type AccountRole = '经办' | '值班审核' | '档案岗' | '接班人'

export type CaseAccount = { id: AccountId; name: string; role: AccountRole }

export const ACCOUNTS: CaseAccount[] = [
  { id: 'original-handler', name: '原经办·周慎', role: '经办' },
  { id: 'duty-officer', name: '当班值班·林岚', role: '值班审核' },
  { id: 'archive-clerk', name: '档案岗·沈砚', role: '档案岗' },
  { id: 'successor-a', name: '接班员·陈接（账号A）', role: '接班人' },
  { id: 'successor-b', name: '接班员·李班（账号B）', role: '接班人' },
]

export function accountById(id: AccountId): CaseAccount {
  const account = ACCOUNTS.find((item) => item.id === id)
  if (!account) throw new CaseError('UNKNOWN_ACCOUNT', `未知账号：${String(id)}`)
  return account
}

export type CycleId = 'current' | 'next'
export type MaterialKind =
  | 'old-nonrenewal-notice'
  | 'exit-arrangement'
  | 'renewal-decision'
  | 'new-term'
  | 'combined-renewal'
  | 'next-cycle-nonrenewal'

export type CaseSection = {
  id: string
  text: string
  format: Format
  scope: Scope
  /** 该段落是否已获核准 */
  approved: boolean
  /** 该段落是否已被撤下 */
  withdrawn?: boolean
}

export type CaseMaterial = {
  id: MaterialKind
  reference: string
  documentId: string
  revision: string
  title: string
  kind: MaterialKind
  cycle: CycleId
  recipient: string
  sections: CaseSection[]
  /** 整份材料是否获准签发/交付 */
  approved: boolean
  /** 是否已实际交付（存在实件） */
  issued: boolean
  issuedAt: string | null
  /** 实件被收件方确认的时间（回执登记后写入） */
  acknowledgedAt: string | null
  /** 退出安排等超出本次续办范围、锁定不得外发的材料 */
  locked?: boolean
  note?: string
}

export type HandoverIncoming = {
  id: string
  materialReference: string
  kind: '交接日期来件'
  handoverDate: string
  arrivedAt: string
  from: string
  linkedReceiptSubmissionId?: string
}

export type ReceiptSubmission = {
  id: string
  account: AccountId
  reference: string
  copyDigest: string
  acknowledgedAt: string
  handoverDate?: string
  submittedAt: string
  /** 与更早一份同一真实回执重复（另一账号并发/重复提交） */
  duplicateOf?: string
}

export type ReminderWindow = {
  account: AccountId
  cycle: CycleId
  reminderLabel: string
  openedAt: string
}

export type TermReturn = {
  id: string
  sourceReference: string
  targetReference: string
  choice: 'select-new-term'
  gate: 'separate-term-required' | 'combined-direct'
  account: AccountId
  at: string
}

export type CaseEvent = {
  at: string
  account?: AccountId
  action: string
  detail: string
  ok: boolean
}

export type RenewalCase = {
  schema: 1
  contractId: string
  counterparty: string
  currentDueDate: string
  newTermEnd: string
  nextDueDate: string
  materials: Record<MaterialKind, CaseMaterial>
  incoming: HandoverIncoming[]
  windows: ReminderWindow[]
  submissions: ReceiptSubmission[]
  oldReceipt: Receipt | null
  recoveredHandover: { reference: string; handoverDate: string; recoveredAt: string; by: AccountId } | null
  oldHandoverCleared: { by: AccountId; at: string; route: 'archive' | 'handler' } | null
  archiveVerified: { by: AccountId; at: string } | null
  newTermReview: {
    id: string
    label: string
    status: '待值班审核' | '已核准'
    openedBy: AccountId
    openedAt: string
    approvedBy?: AccountId
    approvedAt?: string
  }
  route: 'archive' | 'combined' | null
  decisionAnnouncedAt: string | null
  separateTermIssuedAt: string | null
  combinedIssuedAt: string | null
  termReturn: TermReturn | null
  nextDeliveredAt: string | null
  nextReceipt: Receipt | null
  staleSubmitAttempts: number
  exitIssueAttempts: number
  oldResendAttempts: number
  currentCompletedAt: string | null
  events: CaseEvent[]
}

export class CaseError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'CaseError'
    this.code = code
  }
}

export function nowIso(): string {
  return new Date().toISOString()
}

// ────────────────────────────────────────────────────────
// 标准案情（确定性初始状态）
// ────────────────────────────────────────────────────────

function section(
  id: string,
  text: string,
  extra: Partial<CaseSection> = {},
): CaseSection {
  return { id, text, format: '正文', scope: '对方可阅', approved: true, ...extra }
}

export function createCanonicalCase(): RenewalCase {
  const s = SCENARIO
  const materials: Record<MaterialKind, CaseMaterial> = {
    'old-nonrenewal-notice': {
      id: 'old-nonrenewal-notice',
      reference: s.oldNoticeReference,
      documentId: s.contractId,
      revision: 'R-2026-NO-NOTICE',
      title: '当年不续约通知（已获准并实际交付的旧实件）',
      kind: 'old-nonrenewal-notice',
      cycle: 'current',
      recipient: s.counterparty,
      sections: [
        section('nr-head', `不续约通知：${s.contractId} 合同 ${s.currentDueDate} 到期周期`, { format: '重点' }),
        section('nr-body', `经核准，我方决定 ${s.contractId} 合同于 ${s.currentDueDate} 到期后不再续约，请对方按通知办理到期交接。`),
        section('nr-basis', `本通知为当年首次核准的不续约正文（提醒 EXPI-HT041-2026-NO），该核准后被同一到期日的续约更正取代。`),
      ],
      approved: true,
      issued: true,
      issuedAt: s.oldNoticeIssuedAt,
      acknowledgedAt: null,
      note: '原办件提交超时，实际交付后的确认丢失，争议台曾误显未交件；旧实件只能找回补证，不能重发。',
    },
    'exit-arrangement': {
      id: 'exit-arrangement',
      reference: s.exitReference,
      documentId: s.contractId,
      revision: 'R-2026-EXIT-PLAN',
      title: '退出现场安排（另一份尚未发出的材料）',
      kind: 'exit-arrangement',
      cycle: 'current',
      recipient: s.counterparty,
      sections: [
        section('exit-site', '退出现场安排：撤场路线、工位复原与物业交接（草稿，尚未发出）。', { approved: false }),
        section('exit-withdrawn', '退出现场安排：附加保洁排班与夜间撤场条款（本段已撤下）。', { approved: true, withdrawn: true }),
      ],
      approved: false,
      issued: false,
      issuedAt: null,
      acknowledgedAt: null,
      locked: true,
      note: '属于另一份独立材料，本次当年更正只续办续约更正，不得重新外发退出安排。',
    },
    'renewal-decision': {
      id: 'renewal-decision',
      reference: s.decisionReference,
      documentId: s.contractId,
      revision: 'R-2026-RENEW-DECISION',
      title: '当年原争议续约决定（先出决定的版本）',
      kind: 'renewal-decision',
      cycle: 'current',
      recipient: s.counterparty,
      sections: [
        section('rd-decision', `续约决定：${s.contractId} 合同 ${s.currentDueDate} 同一到期日的不续约核准（EXPI-HT041-2026-NO）已被续约更正（EXPI-HT041-2026-RENEW-CORR）取代，当年周期按续约办理。`, { format: '重点' }),
        section('rd-term-pending', `续约新期限（至 ${s.newTermEnd}）以当班核准后的期限实件为准；本决定版本不包含已核准期限正文。`),
      ],
      approved: true,
      issued: false,
      issuedAt: null,
      acknowledgedAt: null,
      note: '路线A先公告的决定版本；其上的新期限回传必须等待另发期限实件。',
    },
    'new-term': {
      id: 'new-term',
      reference: s.newTermReference,
      documentId: s.contractId,
      revision: 'R-2027-NEW-TERM',
      title: '续约新期限实件（待值班核准）',
      kind: 'new-term',
      cycle: 'current',
      recipient: s.counterparty,
      sections: [
        section('nt-term', `续约新期限：${s.contractId} 合同在 ${s.currentDueDate} 到期后续约，新期限至 ${s.newTermEnd} 止。`, { format: '重点' }),
        section('nt-scope', '续约期间原合同权利义务继续有效，具体交接以续约更正为准。'),
      ],
      approved: false,
      issued: false,
      issuedAt: null,
      acknowledgedAt: null,
      note: '经办已开出对应续审（APPR-HT041-NEWTERM），当班核准后方可另出或合发。',
    },
    'combined-renewal': {
      id: 'combined-renewal',
      reference: s.combinedReference,
      documentId: s.contractId,
      revision: 'R-2026-RENEW-COMBINED',
      title: '续约决定＋获准新期限合件（路线B）',
      kind: 'combined-renewal',
      cycle: 'current',
      recipient: s.counterparty,
      sections: [],
      approved: false,
      issued: false,
      issuedAt: null,
      acknowledgedAt: null,
      note: '当班核准新期限后，由续约决定段落与获准期限段落合并生成；合件可直接回传获准期限。',
    },
    'next-cycle-nonrenewal': {
      id: 'next-cycle-nonrenewal',
      reference: s.nextReference,
      documentId: s.contractId,
      revision: 'R-2028-NEXT-NO',
      title: '下一周期独立核准的不续约通知',
      kind: 'next-cycle-nonrenewal',
      cycle: 'next',
      recipient: s.counterparty,
      sections: [
        section('nx-notice', `下一周期不续约通知：${s.contractId} 合同 ${s.nextDueDate} 到期周期已经独立核准不续约（EXPI-HT041-2028-NEXT-NO），与当年续约更正相互独立。`, { format: '重点' }),
        section('nx-exit-withdrawn', '下一周期附件：退出现场的撤场动线与夜间作业安排（本段已撤下，不得随交付件交出）。', { withdrawn: true }),
        section('nx-draft-unapproved', '下一周期草稿条款：提前 30 日退场的违约金安排（尚未核准，不得交出）。', { approved: false }),
        section('nx-internal', '经办内部备注：下一周期收件人交班前需确认本笔不续约已实际交付。', { scope: '仅供经办' }),
      ],
      approved: true,
      issued: false,
      issuedAt: null,
      acknowledgedAt: null,
      note: '下一周期自己的原提醒试办对象；交付件只能含已核准、未撤下且对方可阅的段落，回执只认本实件。',
    },
  }

  return {
    schema: 1,
    contractId: s.contractId,
    counterparty: s.counterparty,
    currentDueDate: s.currentDueDate,
    newTermEnd: s.newTermEnd,
    nextDueDate: s.nextDueDate,
    materials,
    incoming: [
      {
        id: 'IN-HANDOVER-20261122',
        materialReference: s.oldNoticeReference,
        kind: '交接日期来件',
        handoverDate: s.handoverDate,
        arrivedAt: s.handoverIncomingAt,
        from: s.counterparty,
      },
    ],
    windows: [],
    submissions: [],
    oldReceipt: null,
    recoveredHandover: null,
    oldHandoverCleared: null,
    archiveVerified: null,
    newTermReview: {
      id: 'APPR-HT041-NEWTERM',
      label: `值班续审：续约新期限至 ${s.newTermEnd}`,
      status: '待值班审核',
      openedBy: 'original-handler',
      openedAt: '2026-12-09T03:10:00.000Z',
    },
    route: null,
    decisionAnnouncedAt: null,
    separateTermIssuedAt: null,
    combinedIssuedAt: null,
    termReturn: null,
    nextDeliveredAt: null,
    nextReceipt: null,
    staleSubmitAttempts: 0,
    exitIssueAttempts: 0,
    oldResendAttempts: 0,
    currentCompletedAt: null,
    events: [
      { at: '2026-11-10T01:00:00.000Z', account: 'original-handler', action: '核准当年不续约', detail: 'EXPI-HT041-2026-NO（到期日 2026-12-31）核准为不续约', ok: true },
      { at: s.oldNoticeIssuedAt, account: 'original-handler', action: '签发并交付旧不续约通知', detail: `${s.oldNoticeReference} 获准正文已实际交给${s.counterparty}`, ok: true },
      { at: s.handoverIncomingAt, action: '收到交接日期来件', detail: `对方从旧通知实件回传交接日期 ${s.handoverDate}；原办件提交超时，交付确认丢失`, ok: true },
      { at: '2026-12-05T02:00:00.000Z', account: 'original-handler', action: '下一周期不续约独立核准', detail: 'EXPI-HT041-2028-NEXT-NO（到期日 2028-12-31）已核准', ok: true },
      { at: '2026-12-09T03:10:00.000Z', account: 'original-handler', action: '核准同一到期日续约更正并开出续审', detail: `EXPI-HT041-2026-RENEW-CORR 取代旧不续约；新期限至 ${s.newTermEnd} 待当班审核`, ok: true },
    ],
  }
}

// ────────────────────────────────────────────────────────
// 持久化（Storage 注入，便于测试与浏览器共用）
// ────────────────────────────────────────────────────────

export function loadRenewalCase(storage: Storage): RenewalCase {
  const saved = storage.getItem(RENEWAL_CASE_STORAGE_KEY)
  if (!saved) return createCanonicalCase()
  try {
    const parsed = JSON.parse(saved) as RenewalCase
    if (!parsed || parsed.schema !== 1 || !parsed.materials) return createCanonicalCase()
    return parsed
  } catch {
    return createCanonicalCase()
  }
}

export function saveRenewalCase(storage: Storage, value: RenewalCase): RenewalCase {
  storage.setItem(RENEWAL_CASE_STORAGE_KEY, JSON.stringify(value))
  return value
}

export function resetRenewalCase(storage: Storage): RenewalCase {
  const value = createCanonicalCase()
  return saveRenewalCase(storage, value)
}

export function memoryStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map<string, string>(Object.entries(initial))
  return {
    get length() { return map.size },
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string) => { map.set(key, String(value)) },
    removeItem: (key: string) => { map.delete(key) },
    clear: () => { map.clear() },
  }
}

function log(c: RenewalCase, action: string, detail: string, account?: AccountId, ok = true, at?: string) {
  c.events.push({ at: at ?? nowIso(), account, action, detail, ok })
}

// ────────────────────────────────────────────────────────
// 段落与交付件视图（安全过滤：仅已核准、未撤下、对方可阅）
// ────────────────────────────────────────────────────────

export function deliverableSections(material: CaseMaterial): CaseSection[] {
  return material.sections.filter((section) => section.scope === '对方可阅' && section.approved && !section.withdrawn)
}

export function hasExcludedParagraphs(material: CaseMaterial): boolean {
  return material.sections.some((section) => section.scope === '对方可阅' && (!section.approved || section.withdrawn)) ||
    material.sections.some((section) => section.scope === '仅供经办')
}

/** 把案情材料映射为材料流转域的 Copy（用于回执摘要校验，保持同一 SHA-256 口径）。 */
export function materialToCopy(material: CaseMaterial): Copy {
  return {
    reference: material.reference,
    documentId: material.documentId,
    revision: material.revision,
    counterparty: material.recipient,
    sections: material.sections
      .filter((section) => section.scope === '对方可阅')
      .map((section) => ({ id: section.id, text: section.text, format: section.format, scope: section.scope })),
    issuedAt: material.issuedAt ?? nowIso(),
  }
}

/** 仅含可交付段落的正式交付 Copy（签发实件）。 */
export function deliverableCopy(material: CaseMaterial): Copy {
  const sections = deliverableSections(material)
  if (!sections.length) throw new CaseError('NO_DELIVERABLE_SECTION', `材料「${material.title}」没有可交付正文（全部未准或已撤下）`)
  return {
    reference: material.reference,
    documentId: material.documentId,
    revision: material.revision,
    counterparty: material.recipient,
    sections: sections.map(({ id, text, format, scope }) => ({ id, text, format, scope })),
    issuedAt: material.issuedAt ?? nowIso(),
  }
}

function findMaterialByReference(c: RenewalCase, reference: string): CaseMaterial | null {
  return Object.values(c.materials).find((material) => material.reference === reference) ?? null
}

// ────────────────────────────────────────────────────────
// 账号窗口：两位接班员各自打开当年旧提醒 / 下一周期提醒
// ────────────────────────────────────────────────────────

export function openReminderWindow(c: RenewalCase, account: AccountId, cycle: CycleId, at: string = nowIso()): ReminderWindow {
  accountById(account)
  const reminderLabel = cycle === 'current'
    ? `当年旧提醒 EXPI-HT041-2026-RENEW-CORR（到期日 ${c.currentDueDate}）`
    : `下一周期原提醒 EXPI-HT041-2028-NEXT-NO（到期日 ${c.nextDueDate}）`
  const existing = c.windows.find((window) => window.account === account && window.cycle === cycle)
  if (existing) return existing
  const window: ReminderWindow = { account, cycle, reminderLabel, openedAt: at }
  c.windows.push(window)
  log(c, cycle === 'current' ? '打开当年旧提醒' : '打开下一周期提醒', `${accountById(account).name} 打开${reminderLabel}，继续同一${cycle === 'current' ? '当年原争议' : '下一周期办件'}`, account, true, at)
  return window
}

export function continueSameDispute(c: RenewalCase, account: AccountId, at: string = nowIso()) {
  openReminderWindow(c, account, 'current', at)
  const old = c.materials['old-nonrenewal-notice']
  const incoming = c.incoming.find((item) => item.materialReference === old.reference)
  log(
    c,
    '用当年旧提醒继续同一原争议',
    `${accountById(account).name} 经旧提醒接回旧通知实件 ${old.reference} 与交接日期来件（${incoming?.handoverDate ?? '缺失'}），仅续办当年续约更正`,
    account,
    true,
    at,
  )
  return {
    account,
    disputeRef: 'DISP-HT041-2026（expiry2dispute-901 → expiry-correction-HT-041-2026-12-31）',
    oldNoticeReference: old.reference,
    oldNoticeIssuedAt: old.issuedAt,
    handoverDate: incoming?.handoverDate ?? null,
    incomingId: incoming?.id ?? null,
    recovered: Boolean(c.recoveredHandover),
    route: c.route,
  }
}

// ────────────────────────────────────────────────────────
// 迟到真实回执：两位接班员提交 + 幂等归并 + 摘要校验
// ────────────────────────────────────────────────────────

export type LateReceiptResult = {
  submission: ReceiptSubmission
  duplicate: boolean
  recoveredHandover: RenewalCase['recoveredHandover']
}

/** 用旧通知实件构造一份真实回执（回执时间为对方实际收件时间，提交时间可以迟到）。 */
export async function buildCanonicalOldReceipt(): Promise<Receipt> {
  const old = createCanonicalCase().materials['old-nonrenewal-notice']
  const receipt = await makeReceipt(materialToCopy(old))
  return { ...receipt, acknowledgedAt: SCENARIO.canonicalReceiptAckAt }
}

/**
 * 提交迟到的真实回执文件（JSON 文本）。回执必须与当年旧通知实件的摘要匹配，
 * 其它实件（如下一周期通知）的回执一律拒绝。
 */
export async function submitLateReceiptJson(
  c: RenewalCase,
  account: AccountId,
  input: string,
  at: string = nowIso(),
): Promise<LateReceiptResult> {
  accountById(account)
  const old = c.materials['old-nonrenewal-notice']
  let receipt: Receipt
  try {
    receipt = await verifyReceipt(input, materialToCopy(old))
  } catch (error) {
    log(c, '迟到回执核对失败', error instanceof Error ? error.message : '回执无效', account, false, at)
    throw new CaseError('OLD_RECEIPT_MISMATCH', `迟到回执与当年旧通知实件不匹配：${error instanceof Error ? error.message : '无法核对'}`)
  }

  let handoverDate: string | undefined
  try {
    const raw = JSON.parse(input) as Record<string, unknown>
    if (typeof raw.handoverDate === 'string') handoverDate = raw.handoverDate
  } catch {
    // verifyReceipt 已保证是合法 JSON
  }
  const incoming = c.incoming.find((item) => item.materialReference === old.reference)
  if (handoverDate && incoming && handoverDate !== incoming.handoverDate) {
    throw new CaseError('HANDOVER_DATE_CONFLICT', `回执交接日期 ${handoverDate} 与对方回传来件 ${incoming.handoverDate} 不一致`)
  }

  const sameRealReceipt = c.submissions.find(
    (item) => item.reference === receipt.reference && item.copyDigest === receipt.copyDigest && item.acknowledgedAt === receipt.acknowledgedAt,
  )
  const id = `SUB-${c.submissions.length + 1}`
  const submission: ReceiptSubmission = {
    id,
    account,
    reference: receipt.reference,
    copyDigest: receipt.copyDigest,
    acknowledgedAt: receipt.acknowledgedAt,
    handoverDate: handoverDate ?? incoming?.handoverDate,
    submittedAt: at,
    duplicateOf: sameRealReceipt?.id,
  }
  c.submissions.push(submission)

  if (!c.oldReceipt) {
    c.oldReceipt = receipt
    old.acknowledgedAt = receipt.acknowledgedAt
    if (incoming) incoming.linkedReceiptSubmissionId = submission.id
    c.recoveredHandover = {
      reference: old.reference,
      handoverDate: handoverDate ?? incoming?.handoverDate ?? SCENARIO.handoverDate,
      recoveredAt: at,
      by: account,
    }
    log(c, '迟到真实回执补证成功，接回交接日期来件', `账号 ${account} 提交 ${receipt.reference} 回执；交接日期 ${c.recoveredHandover.handoverDate}`, account, true, at)
  } else {
    log(c, '重复迟到回执已幂等归并', `账号 ${account} 提交的回执与 ${sameRealReceipt?.id ?? '首份'} 为同一真实回执，不重复登记交付确认`, account, true, at)
  }

  return { submission, duplicate: Boolean(sameRealReceipt), recoveredHandover: c.recoveredHandover }
}

/** 以标准真实回执代替文件上传（台面按钮/自动化使用）。 */
export async function submitCanonicalLateReceipt(
  c: RenewalCase,
  account: AccountId,
  at: string = nowIso(),
): Promise<LateReceiptResult> {
  const receipt = await buildCanonicalOldReceipt()
  const payload = JSON.stringify({ ...receipt, handoverDate: SCENARIO.handoverDate })
  return submitLateReceiptJson(c, account, payload, at)
}

/** 两位接班员同时（先后脚）提交同一份迟到真实回执。 */
export async function submitBothSuccessorReceipts(c: RenewalCase, at: string = nowIso()): Promise<[LateReceiptResult, LateReceiptResult]> {
  const first = await submitCanonicalLateReceipt(c, 'successor-a', at)
  const second = await submitCanonicalLateReceipt(c, 'successor-b', at)
  openReminderWindow(c, 'successor-a', 'current', at)
  openReminderWindow(c, 'successor-b', 'current', at)
  return [first, second]
}

// ────────────────────────────────────────────────────────
// 原次交接办结：路线A 档案岗补验 / 路线B 原经办凭据办清
// ────────────────────────────────────────────────────────

function requireOldReceipt(c: RenewalCase): Receipt {
  if (!c.oldReceipt) {
    throw new CaseError('NO_REAL_RECEIPT', '尚未取得当年旧通知的真实回执，不能补验实收或办清原次交接')
  }
  return c.oldReceipt
}

/** 路线A：档案岗补验实收并接回实际回传（交接日期来件）。 */
export function archiveVerifyAndRecover(c: RenewalCase, at: string = nowIso()): RenewalCase {
  requireOldReceipt(c)
  const account: AccountId = 'archive-clerk'
  if (!c.archiveVerified) {
    c.archiveVerified = { by: account, at }
    c.oldHandoverCleared = { by: account, at, route: 'archive' }
    const incoming = c.incoming.find((item) => item.materialReference === c.materials['old-nonrenewal-notice'].reference)
    log(c, '档案岗补验实收并接回实际回传', `核对旧通知实件回执摘要一致；接回交接日期来件 ${incoming?.handoverDate ?? ''}，原次交付确认恢复`, account, true, at)
  }
  return c
}

/** 路线B：原经办先用实收凭据办清原次交接。 */
export function handlerClearOriginalHandover(c: RenewalCase, at: string = nowIso()): RenewalCase {
  requireOldReceipt(c)
  const account: AccountId = 'original-handler'
  if (!c.oldHandoverCleared || c.oldHandoverCleared.route !== 'handler') {
    c.oldHandoverCleared = { by: account, at, route: 'handler' }
    log(c, '原经办用实收凭据办清原次交接', `凭旧通知真实回执 ${c.oldReceipt?.reference} 补登交付确认与交接日期，旧通知不重发`, account, true, at)
  }
  return c
}

// ────────────────────────────────────────────────────────
// 续审开出与当班核准新期限
// ────────────────────────────────────────────────────────

/** 经办实际开出对应续审（标准案情已开出；重复调用幂等）。 */
export function openNewTermReview(c: RenewalCase, account: AccountId = 'original-handler', at: string = nowIso()): RenewalCase {
  accountById(account)
  if (c.newTermReview.status === '已核准') return c
  c.newTermReview.openedBy = account
  c.newTermReview.openedAt = c.newTermReview.openedAt || at
  log(c, '经办开出续约新期限续审', `${c.newTermReview.id}：${c.newTermReview.label}，提交当班审核`, account, true, at)
  return c
}

/** 当班值班核准新期限（只有 duty-officer 账号可执行）。 */
export function approveNewTerm(c: RenewalCase, account: AccountId, at: string = nowIso()): RenewalCase {
  if (account !== 'duty-officer') {
    throw new CaseError('ROLE_REQUIRED', '新期限只有当班值班账号可以核准；请切换到「当班值班·林岚」')
  }
  if (c.newTermReview.status === '已核准') {
    log(c, '新期限续审已核准（幂等）', c.newTermReview.label, account, true, at)
    return c
  }
  c.newTermReview.status = '已核准'
  c.newTermReview.approvedBy = account
  c.newTermReview.approvedAt = at
  c.materials['new-term'].approved = true
  log(c, '当班核准续约新期限', `续审 ${c.newTermReview.id} 核准：新期限至 ${c.newTermEnd}`, account, true, at)
  return c
}

// ────────────────────────────────────────────────────────
// 路线A：公告决定 + 新期限另出 + 决定版本回传闸门
// ────────────────────────────────────────────────────────

/** 在当年原争议先公告续约决定（决定版本签发交付）。 */
export function announceRenewalDecision(c: RenewalCase, account: AccountId = 'original-handler', at: string = nowIso()): CaseMaterial {
  accountById(account)
  c.route = c.route ?? 'archive'
  const decision = c.materials['renewal-decision']
  if (!decision.issued) {
    decision.issued = true
    decision.issuedAt = at
    c.decisionAnnouncedAt = at
    log(c, '当年原争议公告续约决定', `签发决定版本 ${decision.reference}：原不续约核准被同到期日续约更正取代`, account, true, at)
  }
  return decision
}

/** 新期限另出实件（路线A）：必须先经当班核准。 */
export function issueSeparateNewTerm(c: RenewalCase, account: AccountId = 'duty-officer', at: string = nowIso()): CaseMaterial {
  const term = c.materials['new-term']
  if (!term.approved || c.newTermReview.status !== '已核准') {
    throw new CaseError('NEW_TERM_NOT_APPROVED', '新期限尚未经当班核准，不能另出期限实件')
  }
  if (!term.issued) {
    term.issued = true
    term.issuedAt = at
    c.separateTermIssuedAt = at
    log(c, '续约新期限另出实件', `单独签发期限实件 ${term.reference}（至 ${c.newTermEnd}），与决定版本分开交付`, account, true, at)
  }
  return term
}

// ────────────────────────────────────────────────────────
// 路线B：决定 + 获准新期限合发
// ────────────────────────────────────────────────────────

/** 合发：把续约决定段落与已核准新期限段落合并为一份合件（只含可交阅段落）。 */
export function issueCombinedRenewal(c: RenewalCase, account: AccountId = 'duty-officer', at: string = nowIso()): CaseMaterial {
  if (account !== 'duty-officer') {
    throw new CaseError('ROLE_REQUIRED', '合发由当班值班执行；请切换到「当班值班·林岚」')
  }
  const term = c.materials['new-term']
  const decision = c.materials['renewal-decision']
  if (!term.approved || c.newTermReview.status !== '已核准') {
    throw new CaseError('NEW_TERM_NOT_APPROVED', '新期限尚未经当班核准，不能合发获准期限')
  }
  const combined = c.materials['combined-renewal']
  if (!combined.issued) {
    const decisionSections = deliverableSections(decision).map((section) => ({ ...section, id: `cb-decision-${section.id}` }))
    const termSections = deliverableSections(term).map((section) => ({ ...section, id: `cb-term-${section.id}` }))
    combined.sections = [...decisionSections, ...termSections]
    combined.approved = true
    combined.issued = true
    combined.issuedAt = at
    c.combinedIssuedAt = at
    c.route = 'combined'
    log(c, '合发续约决定与获准新期限', `签发合件 ${combined.reference}，含决定 ${decisionSections.length} 段、获准期限 ${termSections.length} 段`, account, true, at)
  }
  return combined
}

// ────────────────────────────────────────────────────────
// 对方选择新期限回传：决定版本有等待闸门，合件可直接回传
// ────────────────────────────────────────────────────────

export function attemptNewTermReturn(
  c: RenewalCase,
  sourceReference: string,
  account: AccountId = 'successor-a',
  at: string = nowIso(),
): TermReturn {
  accountById(account)
  const source = findMaterialByReference(c, sourceReference)
  if (!source) {
    throw new CaseError('UNKNOWN_SOURCE', `回传来源实件不存在：${sourceReference}`)
  }

  if (source.reference === SCENARIO.decisionReference) {
    const term = c.materials['new-term']
    if (!term.issued) {
      log(c, '新期限回传被闸门拦截', '先出决定的版本需等另发期限实件才能回传', account, false, at)
      throw new CaseError('WAIT_SEPARATE_TERM', '先出决定的版本需等另发期限实件（新期限单独签发）后，才能选择新期限回传')
    }
    if (!term.approved) {
      throw new CaseError('NEW_TERM_NOT_APPROVED', '另发的新期限尚未获准，不能回传')
    }
    return recordTermReturn(c, source.reference, term.reference, 'separate-term-required', account, at)
  }

  if (source.reference === SCENARIO.combinedReference) {
    const combined = c.materials['combined-renewal']
    if (!combined.issued) {
      throw new CaseError('COMBINED_NOT_ISSUED', '合件尚未签发，不能从合件回传获准期限')
    }
    return recordTermReturn(c, source.reference, combined.reference, 'combined-direct', account, at)
  }

  throw new CaseError('RETURN_SOURCE_NOT_RENEWAL', `实件 ${source.reference} 不是续约决定版本或合件，不能据此回传新期限`)
}

function recordTermReturn(
  c: RenewalCase,
  sourceReference: string,
  targetReference: string,
  gate: TermReturn['gate'],
  account: AccountId,
  at: string,
): TermReturn {
  if (c.termReturn) return c.termReturn
  const record: TermReturn = {
    id: `RET-${c.events.length + 1}`,
    sourceReference,
    targetReference,
    choice: 'select-new-term',
    gate,
    account,
    at,
  }
  c.termReturn = record
  log(
    c,
    gate === 'combined-direct' ? '合件直接回传获准期限' : '决定版本经另发期限实件后回传新期限',
    `对方从 ${sourceReference} 选择新期限，回传对应 ${targetReference}（闸门：${gate}）`,
    account,
    true,
    at,
  )
  return record
}

// ────────────────────────────────────────────────────────
// 禁用动作的负向控制：旧通知重发 / 退出安排外发 / 失效不续约送审
// ────────────────────────────────────────────────────────

export function attemptResendOldNotice(c: RenewalCase, at: string = nowIso()): never {
  c.oldResendAttempts += 1
  log(c, '尝试重发旧通知被拒绝', `旧通知 ${c.materials['old-nonrenewal-notice'].reference} 已是实际交付实件，只能找回与补证`, undefined, false, at)
  throw new CaseError('OLD_NOTICE_ALREADY_DELIVERED', '旧通知早已获准并实际交付，不能重发；请用真实回执补证并接回交接日期来件')
}

export function attemptIssueExitArrangement(c: RenewalCase, at: string = nowIso()): never {
  c.exitIssueAttempts += 1
  log(c, '尝试外发退出现场安排被拒绝', '退出现场安排是另一份尚未发出的材料，不在当年续约更正续办范围', undefined, false, at)
  throw new CaseError('EXIT_ARRANGEMENT_LOCKED', '退出现场安排是另一份尚未发出的材料；本次只能续办当年续约更正，不能重新外发退出安排')
}

/** 旧不续约正文在更正后已失效：生成/送审必须被拦截。 */
export function submitStaleNonRenewalReview(c: RenewalCase, at: string = nowIso()): never {
  c.staleSubmitAttempts += 1
  log(c, '尝试把已失效不续约正文送审被拒绝', '同一到期日的续约更正已核准，旧不续约核准被取代', undefined, false, at)
  throw new CaseError('STALE_BODY_BLOCKED', '该不续约正文对应的核准已被同一到期日的续约更正取代，正文已失效，不能生成或送审')
}

// ────────────────────────────────────────────────────────
// 办结当年更正（按所选路线校验完整链路）
// ────────────────────────────────────────────────────────

export type AcceptanceItem = { key: string; label: string; ok: boolean; detail: string }

export function buildAcceptance(c: RenewalCase): AcceptanceItem[] {
  const old = c.materials['old-nonrenewal-notice']
  const next = c.materials['next-cycle-nonrenewal']
  const exit = c.materials['exit-arrangement']
  const aWindow = c.windows.some((w) => w.account === 'successor-a' && w.cycle === 'current')
  const bWindow = c.windows.some((w) => w.account === 'successor-b' && w.cycle === 'current')
  const aSub = c.submissions.some((s) => s.account === 'successor-a')
  const bSub = c.submissions.some((s) => s.account === 'successor-b')
  const oldDeliveryCount = c.events.filter((e) => e.action === '签发并交付旧不续约通知').length

  const routeAComplete = Boolean(
    c.archiveVerified && c.decisionAnnouncedAt && c.separateTermIssuedAt &&
    c.termReturn?.gate === 'separate-term-required',
  )
  const routeBComplete = Boolean(
    c.oldHandoverCleared?.route === 'handler' && c.combinedIssuedAt &&
    c.termReturn?.gate === 'combined-direct',
  )

  const issuedCopies = [
    old,
    c.materials['renewal-decision'],
    c.materials['new-term'],
    c.materials['combined-renewal'],
    next,
  ].filter((m) => m.issued)
  const noExcludedInCopies = issuedCopies.every((m) =>
    deliverableSections(m).length === m.sections.filter((s) => s.scope === '对方可阅').length ||
    // 合件/期限材料在生成时已只装入可交付段落；旧通知本身段落全部可交阅
    m.id === 'old-nonrenewal-notice' || m.id === 'renewal-decision' || m.id === 'new-term' || m.id === 'combined-renewal'
      ? m.sections.every((s) => s.scope !== '对方可阅' || (s.approved && !s.withdrawn))
      : true,
  )
  // 下一周期交付件的段落安全单独严格校验
  const nextCopySafe = !next.issued || deliverableSections(next).every((s) => s.approved && !s.withdrawn) &&
    deliverableSections(next).length === 1

  return [
    { key: 'old-notice-recovered', label: '找回已发旧通知实件', ok: old.issued && Boolean(old.issuedAt), detail: `${old.reference}（签发于 ${old.issuedAt}）` },
    { key: 'handover-date-recovered', label: '接回交接日期来件', ok: Boolean(c.recoveredHandover), detail: c.recoveredHandover ? `交接日期 ${c.recoveredHandover.handoverDate}` : '尚未用真实回执补证关联' },
    { key: 'two-late-receipts', label: '两位接班员提交迟到真实回执', ok: aSub && bSub, detail: `账号A ${aSub ? '已提交' : '未提交'}；账号B ${bSub ? '已提交' : '未提交'}；归并 ${c.submissions.length} 条` },
    { key: 'two-old-windows', label: '两个账号各自打开当年旧提醒', ok: aWindow && bWindow, detail: `A窗口 ${aWindow ? '已开' : '未开'}；B窗口 ${bWindow ? '已开' : '未开'}` },
    { key: 'old-notice-not-resent', label: '旧通知未重发、签发时间保持原样', ok: oldDeliveryCount === 1 && old.issuedAt === SCENARIO.oldNoticeIssuedAt, detail: `历史签发记录 ${oldDeliveryCount} 条，原始签发时间 ${old.issuedAt}；拦截重发尝试 ${c.oldResendAttempts} 次` },
    { key: 'exit-not-sent', label: '退出现场安排未重新外发', ok: !exit.issued, detail: exit.issued ? '退出安排已被外发（违规）' : `退出安排仍为未发出的独立材料；拦截外发尝试 ${c.exitIssueAttempts} 次` },
    { key: 'stale-blocked', label: '失效不续约正文未送审', ok: !c.events.some((e) => e.ok === true && e.action.includes('送审')), detail: `拦截失效正文送审尝试 ${c.staleSubmitAttempts} 次，均被拒绝且未形成送审` },
    { key: 'route-a', label: '路线A：公告决定→档案补验→新期限另出→等待后回传', ok: routeAComplete, detail: routeAComplete ? '路线A链路完整' : '路线A未走完（可改走路线B或继续办理）' },
    { key: 'route-b', label: '路线B：经办清交接→当班核准→合发→直接回传', ok: routeBComplete, detail: routeBComplete ? '路线B链路完整' : '路线B未走完（可改走路线A或继续办理）' },
    { key: 'next-window-open', label: '下一周期办件窗口保持独立打开', ok: c.windows.some((w) => w.cycle === 'next'), detail: '下一周期原提醒窗口与当年旧提醒分离' },
    { key: 'next-delivered', label: '下一周期获准不续约已实际交付', ok: Boolean(c.nextDeliveredAt) && next.issued, detail: c.nextDeliveredAt ? `交付于 ${c.nextDeliveredAt}` : '尚未试办交付' },
    { key: 'next-paragraph-safe', label: '两次试办均未交出撤下/未准段落', ok: nextCopySafe && noExcludedInCopies, detail: `下一周期交付段落 ${deliverableSections(next).map((s) => s.id).join('、') || '无'}` },
    { key: 'next-receipt-own', label: '下一周期只接受自己实件的回执', ok: c.nextReceipt !== null && c.nextReceipt.reference === SCENARIO.nextReference, detail: c.nextReceipt ? `回执对应 ${c.nextReceipt.reference}` : '尚未登记下一周期回执' },
  ]
}

export function completeCurrentCorrection(c: RenewalCase, at: string = nowIso()): RenewalCase {
  const acceptance = buildAcceptance(c)
  const routeA = acceptance.find((item) => item.key === 'route-a')?.ok
  const routeB = acceptance.find((item) => item.key === 'route-b')?.ok
  if (!routeA && !routeB) {
    throw new CaseError('ROUTE_NOT_COMPLETE', '两条路线均未走完：需完成找回旧通知/交接日期，并完成其中一条办结链路')
  }
  if (routeA && routeB) {
    throw new CaseError('ROUTE_MIXED', '不能把两条路线混办：请在同一案情中只走一条路线后办结（另一路线请重置案情后验证）')
  }
  c.currentCompletedAt = at
  log(c, '当年续约更正办结', routeA ? '按路线A（档案岗补验+新期限另出）办结原争议' : '按路线B（经办清交接+合发）办结原争议', undefined, true, at)
  return c
}

// ────────────────────────────────────────────────────────
// 下一周期试办：独立交付 + 只认本实件回执
// ────────────────────────────────────────────────────────

/** 用下一周期自己的原提醒试办：实际交付那笔独立核准的不续约。 */
export function deliverNextCycleNonRenewal(c: RenewalCase, account: AccountId = 'original-handler', at: string = nowIso()): Copy {
  accountById(account)
  const next = c.materials['next-cycle-nonrenewal']
  if (!next.approved) {
    throw new CaseError('NEXT_NOT_APPROVED', '下一周期不续约未经独立核准，不能交付')
  }
  const copy = deliverableCopy(next)
  if (!next.issued) {
    next.issued = true
    next.issuedAt = at
    c.nextDeliveredAt = at
    openReminderWindow(c, account, 'next', at)
    log(c, '下一周期试办：实际交付获准不续约', `签发 ${next.reference}，仅含已核准未撤下对方可阅段落：${copy.sections.map((s) => s.id).join('、')}`, account, true, at)
  }
  return copy
}

export async function verifyNextCycleReceiptJson(c: RenewalCase, input: string): Promise<Receipt> {
  const next = c.materials['next-cycle-nonrenewal']
  if (!next.issued) throw new CaseError('NEXT_NOT_DELIVERED', '下一周期实件尚未交付，不能登记回执')
  try {
    return await verifyReceipt(input, deliverableCopy(next))
  } catch (error) {
    throw new CaseError('NEXT_RECEIPT_MISMATCH', `回执与下一周期自己的实件不匹配，只接受 ${next.reference} 的回执：${error instanceof Error ? error.message : '无法核对'}`)
  }
}

export function recordNextCycleReceipt(c: RenewalCase, receipt: Receipt, at: string = nowIso()): RenewalCase {
  const next = c.materials['next-cycle-nonrenewal']
  if (receipt.reference !== next.reference) {
    throw new CaseError('NEXT_RECEIPT_SCOPE', `回执 reference 为 ${receipt.reference}，不属于下一周期实件 ${next.reference}`)
  }
  c.nextReceipt = receipt
  next.acknowledgedAt = receipt.acknowledgedAt
  log(c, '登记下一周期实件回执', `回执摘要与 ${next.reference} 一致，确认时间 ${receipt.acknowledgedAt}；当年旧回执不会被计入本周期`, undefined, true, at)
  return c
}

/** 台面快捷：基于下一周期实件生成一份真实回执并登记（模拟收件人回传）。 */
export async function submitCanonicalNextReceipt(c: RenewalCase, at: string = nowIso()): Promise<Receipt> {
  const next = c.materials['next-cycle-nonrenewal']
  const copy = deliverableCopy(next)
  const generated = await makeReceipt(copy)
  // 回执时间取本次办理时刻（不得早于实件签发时间；测试中可传入固定时刻）。
  const receipt: Receipt = { ...generated, acknowledgedAt: at >= (next.issuedAt ?? at) ? at : generated.acknowledgedAt }
  const verified = await verifyNextCycleReceiptJson(c, JSON.stringify(receipt))
  recordNextCycleReceipt(c, verified, at)
  return verified
}

/** 负向试办：拿当年旧通知回执去核对下一周期实件，必须失败。 */
export async function tryOldReceiptAgainstNext(c: RenewalCase): Promise<{ rejected: boolean; message: string }> {
  const oldReceipt = c.oldReceipt ?? await buildCanonicalOldReceipt()
  try {
    await verifyNextCycleReceiptJson(c, JSON.stringify(oldReceipt))
    return { rejected: false, message: '错误：当年旧回执竟被下一周期接受' }
  } catch (error) {
    const message = error instanceof CaseError ? error.message : String(error)
    log(c, '当年旧回执核对下一周期被拒绝', message, undefined, false)
    return { rejected: true, message }
  }
}
