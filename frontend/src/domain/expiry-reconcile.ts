/**
 * 到期提醒 ↔ 争议记录：同一到期周期的核准对账。
 *
 * 修复要点：
 *  - 同一「文档编号 + 到期日期」构成一个到期周期（cycle）。
 *  - 一个周期内可能先后核准多份提醒：先核准「不续约」，再核准同一到期日的
 *    「续约更正」。后核准的更正为当前有效结论，先前的否定核准被取代（superseded）。
 *  - 争议台只能跟随「当前有效」的提醒生成/送审材料；已被取代的不续约正文一律
 *    视为失效，不得再生成、重复送审。
 *  - 不同到期日的周期（例如下一周期独立核准的不续约）彼此独立，旧周期的对账
 *    不会关闭或占用下一周期的办件窗口。
 */

import { listRows, saveRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'

export type RenewalClass = 'negative' | 'positive' | 'unknown'

export type ExpiryCycle = {
  cycleKey: string
  docId: string
  dueDate: string
  /** 该周期内的全部到期提醒（按 id / 登记日期升序） */
  rows: EntryRow[]
  /** 其中已核准的提醒（按核准先后的近似顺序） */
  approvedRows: EntryRow[]
  /** 当前有效核准：最后一份（最新）已核准且结论明确的提醒 */
  effective: EntryRow | null
  /** 被后续续约更正取代的旧核准 */
  superseded: EntryRow[]
  /** 最新的续约更正行（若有） */
  correction: EntryRow | null
  intentClass: RenewalClass
  intent: string
}

export type CycleMaterialEvaluation = {
  allowed: boolean
  code: 'OK_NEGATIVE' | 'SUPERSEDED' | 'RENEWED' | 'NO_APPROVED' | 'UNKNOWN_INTENT'
  cycleKey: string
  docId: string
  dueDate: string
  sourceExpiryId?: number
  effectiveExpiryId?: number
  intent: string
  message: string
  /** 即使被拦截也给出旧正文摘要，便于台面上核对（绝不允许送审） */
  staleBody?: string
}

export type ReconcileReport = {
  cycles: ExpiryCycle[]
  withdrawnDisputeIds: number[]
  createdDisputeIds: number[]
  correctionDisputeIds: number[]
  messages: string[]
}

const NEGATIVE_MARKERS = ['不续约', '不再续约', '不予续约', '终止续约', '到期终止', '拒绝续约', '放弃续约', '不考虑续约', '终止', '拒绝', '放弃']
const POSITIVE_MARKERS = ['续约', '续签', '续期']
const CORRECTION_MARKERS = ['续约更正', '更正为续约', '改为续约', '变更为续约', '续约决定', '更正']

export function cycleKeyOf(docId: string, dueDate: string): string {
  return `${String(docId ?? '').trim()}::${String(dueDate ?? '').trim()}`
}

export function expiryCycleKey(row: EntryRow): string {
  return cycleKeyOf(String(row['文档编号'] ?? ''), String(row['到期日期'] ?? ''))
}

/** 先判否定：「不续约」里虽然含「续约」，但语义是否定。 */
export function classifyRenewalIntent(intent: unknown): RenewalClass {
  const text = String(intent ?? '').trim()
  if (!text) return 'unknown'
  if (NEGATIVE_MARKERS.some((marker) => text.includes(marker))) return 'negative'
  if (POSITIVE_MARKERS.some((marker) => text.includes(marker))) return 'positive'
  return 'unknown'
}

/** 是否为明确的续约更正行（同到期日对旧结论的修正）。 */
export function isRenewalCorrection(row: EntryRow): boolean {
  const intent = String(row['续约意向'] ?? '')
  const note = String(row['备注'] ?? '')
  const linked = String(row['更正对象提醒标识'] ?? row['取代提醒标识'] ?? row['关联原提醒'] ?? '')
  if (linked) return true
  return CORRECTION_MARKERS.some((marker) => `${intent} ${note}`.includes(marker)) &&
    classifyRenewalIntent(intent) === 'positive'
}

function rowOrder(row: EntryRow): number {
  return Number(row.id) || 0
}

function dateOrder(row: EntryRow): string {
  return String(row['登记日期'] ?? '')
}

/** 把到期提醒按「文档编号 + 到期日期」分组并计算周期有效结论。 */
export function groupExpiryCycles(expiryRows: EntryRow[]): ExpiryCycle[] {
  const groups = new Map<string, EntryRow[]>()
  for (const row of expiryRows) {
    const key = expiryCycleKey(row)
    const list = groups.get(key)
    if (list) list.push(row)
    else groups.set(key, [row])
  }

  const cycles: ExpiryCycle[] = []
  for (const [cycleKey, rows] of groups) {
    const sorted = [...rows].sort((a, b) => rowOrder(a) - rowOrder(b) || dateOrder(a).localeCompare(dateOrder(b)))
    const docId = String(sorted[0]['文档编号'] ?? '')
    const dueDate = String(sorted[0]['到期日期'] ?? '')
    const approvedRows = sorted.filter((row) => row.status === '已核准')

    // 有效核准：最新一份已核准行；若最新行结论不明，向前找最后一份结论明确的。
    let effective: EntryRow | null = null
    for (let i = approvedRows.length - 1; i >= 0; i--) {
      if (classifyRenewalIntent(approvedRows[i]['续约意向']) !== 'unknown') {
        effective = approvedRows[i]
        break
      }
    }
    if (!effective && approvedRows.length) effective = approvedRows[approvedRows.length - 1]

    const correction = approvedRows
      .filter((row) => isRenewalCorrection(row))
      .sort((a, b) => rowOrder(b) - rowOrder(a))[0] ?? null

    const superseded: EntryRow[] = []
    if (effective) {
      for (const row of approvedRows) {
        if (Number(row.id) === Number(effective.id)) continue
        // 被更新的、结论不同的核准取代；或被显式更正行取代。
        const later = approvedRows.some((other) =>
          rowOrder(other) > rowOrder(row) && Number(other.id) !== Number(row.id),
        )
        const overwrittenByCorrection = correction && rowOrder(correction) > rowOrder(row) &&
          classifyRenewalIntent(row['续约意向']) === 'negative' &&
          classifyRenewalIntent(correction['续约意向']) === 'positive'
        if ((later && classifyRenewalIntent(row['续约意向']) === 'negative') || overwrittenByCorrection) {
          superseded.push(row)
        }
      }
    }

    const intent = effective ? String(effective['续约意向'] ?? '') : ''
    cycles.push({
      cycleKey,
      docId,
      dueDate,
      rows: sorted,
      approvedRows,
      effective,
      superseded,
      correction,
      intentClass: effective ? classifyRenewalIntent(effective['续约意向']) : 'unknown',
      intent,
    })
  }

  return cycles.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.docId.localeCompare(b.docId))
}

export function getExpiryCycle(docId: string, dueDate?: string, expiryRows: EntryRow[] = listRows('expiry')): ExpiryCycle | null {
  const cycles = groupExpiryCycles(expiryRows)
  if (dueDate !== undefined && dueDate !== '') {
    return cycles.find((cycle) => cycle.docId === docId && cycle.dueDate === String(dueDate)) ?? null
  }
  const sameDoc = cycles.filter((cycle) => cycle.docId === docId)
  return sameDoc[0] ?? null
}

/** 供工作台跨模块面板使用：为某合同挑选当前应触发争议的有效否定周期。 */
export function pickExpiryForDisputeTrigger(docId: string): { expiry: EntryRow; cycle: ExpiryCycle } | null {
  const cycles = groupExpiryCycles(listRows('expiry')).filter((cycle) => cycle.docId === docId)
  const negative = cycles
    .filter((cycle) => cycle.effective && cycle.intentClass === 'negative')
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
  const chosen = negative[0] ?? null
  return chosen && chosen.effective ? { expiry: chosen.effective, cycle: chosen } : null
}

function disputeMarkerForExpiry(expiryId: number | string): string {
  return `expiry2dispute-${expiryId}`
}

export function correctionDisputeMarker(docId: string, dueDate: string): string {
  return `expiry-correction-${docId}-${dueDate}`
}

function linkedToCycle(dispute: EntryRow, cycle: ExpiryCycle): boolean {
  if (String(dispute['文档编号'] ?? '') !== cycle.docId) return false
  const marker = String(dispute['争议标识'] ?? '')
  const note = String(dispute['备注'] ?? '')
  if (marker === correctionDisputeMarker(cycle.docId, cycle.dueDate)) return true
  return cycle.rows.some((row) =>
    marker === disputeMarkerForExpiry(Number(row.id)) ||
    note.includes(`到期提醒#${row.id}`) ||
    note.includes(`EXPI`) && String(row['提醒标识'] ?? '') && note.includes(String(row['提醒标识'])),
  )
}

function today(): string {
  return new Date().toISOString().slice(0, 10)
}

/**
 * 对账并落盘：
 *  - 被取代的旧否定提醒对应的自动争议 → 撤回并标注失效；
 *  - 有效结论为续约更正的周期 → 确保存在一条「续约更正争议」且状态可办理；
 *  - 有效结论仍为不续约的周期 → 确保其自动争议存在（重复调用不重复建单）。
 */
export function reconcileExpiryDisputes(): ReconcileReport {
  const expiryRows = listRows('expiry')
  const disputeRows = listRows('dispute')
  const cycles = groupExpiryCycles(expiryRows)

  const withdrawnDisputeIds: number[] = []
  const createdDisputeIds: number[] = []
  const correctionDisputeIds: number[] = []
  const messages: string[] = []
  let nextDisputeId = Math.max(0, ...disputeRows.map((row) => Number(row.id) || 0))

  const nextDisputes = [...disputeRows]

  const findDisputeIndex = (marker: string) =>
    nextDisputes.findIndex((row) => String(row['争议标识'] ?? '') === marker)

  for (const cycle of cycles) {
    // 1) 撤回被取代的不续约自动争议
    for (const old of cycle.superseded) {
      const marker = disputeMarkerForExpiry(Number(old.id))
      const idx = findDisputeIndex(marker)
      if (idx < 0) continue
      const dispute = nextDisputes[idx]
      if (dispute.status === '已撤回') continue
      const reason = `[对账撤回] 到期提醒#${old.id} 的「${String(old['续约意向'] ?? '不续约')}」核准，已被同一到期日（${cycle.dueDate}）的续约更正#${cycle.effective?.id ?? ''}取代，不续约正文失效，停止生成与送审`
      nextDisputes[idx] = {
        ...dispute,
        status: '已撤回',
        pending: false,
        abnormal: true,
        当前状态: `原不续约结论已被续约更正取代（${cycle.dueDate} 周期）`,
        备注: `${String(dispute['备注'] ?? '')} ${reason}`.trim(),
      }
      withdrawnDisputeIds.push(Number(dispute.id))
      messages.push(`争议#${dispute.id}（${marker}）已按续约更正对账撤回`)
    }

    // 2) 续约更正周期：确保更正争议存在
    if (cycle.intentClass === 'positive' && cycle.effective) {
      const marker = correctionDisputeMarker(cycle.docId, cycle.dueDate)
      let idx = findDisputeIndex(marker)
      if (idx < 0) {
        nextDisputeId += 1
        const dispute: EntryRow = {
          id: nextDisputeId,
          status: '待审读',
          pending: true,
          abnormal: false,
          文档编号: cycle.docId,
          争议条款: `合同到期续约更正-${cycle.docId}（${cycle.dueDate} 到期）`,
          当前状态: `同一到期日续约更正已核准（提醒#${cycle.effective.id}）：按续约办理，原不续约争议终止`,
          争议标识: marker,
          经手律师: String(cycle.effective['经手律师'] ?? ''),
          登记日期: today(),
          备注: `对账同步：到期提醒#${cycle.effective.id} 续约更正取代旧否定核准 ${cycle.superseded.map((row) => `#${row.id}`).join('、') || '—'}`,
        }
        nextDisputes.push(dispute)
        createdDisputeIds.push(nextDisputeId)
        correctionDisputeIds.push(nextDisputeId)
        messages.push(`已为续约更正周期 ${cycle.cycleKey} 建立争议#${nextDisputeId}`)
      } else {
        correctionDisputeIds.push(Number(nextDisputes[idx].id))
        const dispute = nextDisputes[idx]
        if (dispute.status === '拟稿' || dispute.status === '已撤回') {
          nextDisputes[idx] = { ...dispute, status: '待审读', pending: true }
        }
      }
      continue
    }

    // 3) 仍为否定的有效周期：幂等确保自动争议存在
    if (cycle.intentClass === 'negative' && cycle.effective) {
      const marker = disputeMarkerForExpiry(Number(cycle.effective.id))
      if (findDisputeIndex(marker) < 0) {
        nextDisputeId += 1
        const intent = cycle.intent
        const dispute: EntryRow = {
          id: nextDisputeId,
          status: '拟稿',
          pending: true,
          abnormal: false,
          文档编号: cycle.docId,
          争议条款: `合同到期争议-${cycle.docId}`,
          当前状态: `续约意向为「${intent}」，启动争议程序`,
          争议标识: marker,
          经手律师: String(cycle.effective['经手律师'] ?? ''),
          登记日期: today(),
          备注: `到期提醒#${cycle.effective.id}续约意向否定，自动触发争议`,
        }
        nextDisputes.push(dispute)
        createdDisputeIds.push(nextDisputeId)
        messages.push(`已为不续约周期 ${cycle.cycleKey} 建立争议#${nextDisputeId}`)
      }
    }
  }

  // 清理可能由旧逻辑为同一周期重复生成、且仍指向被取代提醒的游离争议
  for (const dispute of nextDisputes) {
    if (dispute.status === '已撤回') continue
    const cycle = cycles.find((c) => linkedToCycle(dispute, c))
    if (!cycle) continue
    const staleFromSuperseded = cycle.superseded.some((old) =>
      String(dispute['争议标识'] ?? '') === disputeMarkerForExpiry(Number(old.id)) ||
      String(dispute['备注'] ?? '').includes(`到期提醒#${old.id}`),
    )
    if (staleFromSuperseded) {
      const idx = nextDisputes.findIndex((row) => Number(row.id) === Number(dispute.id))
      if (idx >= 0) {
        nextDisputes[idx] = { ...nextDisputes[idx], status: '已撤回', pending: false, abnormal: true }
        if (!withdrawnDisputeIds.includes(Number(dispute.id))) withdrawnDisputeIds.push(Number(dispute.id))
      }
    }
  }

  saveRows('dispute', nextDisputes)
  return { cycles, withdrawnDisputeIds, createdDisputeIds, correctionDisputeIds, messages }
}

/**
 * 评估某条到期提醒能否生成/送审争议材料。
 * 被同周期续约更正取代的旧不续约核准 → 拦截；当前有效为续约 → 拦截。
 */
export function evaluateDisputeMaterial(input: { expiryId?: number; docId?: string; dueDate?: string }): CycleMaterialEvaluation {
  const expiryRows = listRows('expiry')
  let row: EntryRow | null = null
  let cycle: ExpiryCycle | null = null

  if (input.expiryId !== undefined) {
    row = expiryRows.find((item) => Number(item.id) === Number(input.expiryId)) ?? null
    if (row) cycle = getExpiryCycle(String(row['文档编号'] ?? ''), String(row['到期日期'] ?? ''), expiryRows)
  } else if (input.docId) {
    cycle = getExpiryCycle(input.docId, input.dueDate, expiryRows)
    row = cycle?.effective ?? null
  }

  if (!row || !cycle) {
    return {
      allowed: false, code: 'NO_APPROVED', cycleKey: '', docId: input.docId ?? '', dueDate: input.dueDate ?? '',
      intent: '',
      message: '未找到对应的到期提醒周期，不能生成争议材料',
    }
  }

  const base = {
    cycleKey: cycle.cycleKey,
    docId: cycle.docId,
    dueDate: cycle.dueDate,
    sourceExpiryId: Number(row.id),
    effectiveExpiryId: cycle.effective ? Number(cycle.effective.id) : undefined,
    intent: String(row['续约意向'] ?? ''),
  }

  if (row.status !== '已核准') {
    return { ...base, allowed: false, code: 'NO_APPROVED', message: `到期提醒 #${row.id} 尚未核准，不能生成争议材料` }
  }

  if (cycle.superseded.some((old) => Number(old.id) === Number(row.id))) {
    return {
      ...base,
      allowed: false,
      code: 'SUPERSEDED',
      staleBody: buildNonRenewalBody(row, cycle),
      message: `到期提醒 #${row.id} 的不续约核准已被同一到期日（${cycle.dueDate}）的续约更正 #${cycle.effective?.id} 取代，不续约正文已失效，禁止生成并送审`,
    }
  }

  if (cycle.effective && Number(cycle.effective.id) !== Number(row.id)) {
    return {
      ...base,
      allowed: false,
      code: 'SUPERSEDED',
      staleBody: buildNonRenewalBody(row, cycle),
      message: `该提醒不是 ${cycle.dueDate} 周期的当前有效核准（有效为 #${cycle.effective.id}），不能据此送审`,
    }
  }

  if (cycle.intentClass === 'positive') {
    return {
      ...base,
      allowed: false,
      code: 'RENEWED',
      message: `该到期周期已更正为续约（提醒 #${row.id}），无需也不能生成不续约争议材料`,
    }
  }

  if (cycle.intentClass === 'unknown') {
    return { ...base, allowed: false, code: 'UNKNOWN_INTENT', message: `续约意向「${base.intent}」无法判定为不续约，不能生成不续约材料` }
  }

  return {
    ...base,
    allowed: true,
    code: 'OK_NEGATIVE',
    staleBody: buildNonRenewalBody(row, cycle),
    message: `周期 ${cycle.cycleKey} 当前有效结论为不续约（提醒 #${row.id}），可以生成争议材料`,
  }
}

function buildNonRenewalBody(row: EntryRow, cycle: ExpiryCycle): string {
  return [
    '【到期不续约争议材料】',
    `合同编号：${cycle.docId}`,
    `到期日期：${cycle.dueDate}`,
    `核准提醒：#${row.id}（${String(row['提醒标识'] ?? '')}）`,
    `续约意向：${String(row['续约意向'] ?? '不续约')}`,
    `经办律师：${String(row['经手律师'] ?? '')}`,
    `正文：我方核准于 ${cycle.dueDate} 合同到期后不再续约，并据此启动到期争议处理与交接安排。`,
  ].join('\n')
}
