/**
 * 续约接续台 ↔ 工作台本地台账 / 合同材料流转台账 的桥接。
 *
 * 续约引擎（renewal-case.ts）保持独立、可单测；本模块只负责把标准案情与关键
 * 状态同步到既有共享存储：
 *  - `contract-review-desk:entries`：到期提醒、值班续审、争议记录（让 /expiry、
 *    /dispute 页面与接续台完全对得上）；
 *  - `contract-review-desk:circulation:v1`：当年已实际交付的旧不续约通知实件
 *    （与续约引擎使用同一套 SHA-256 回执口径），可在「合同材料流转」页继续核对。
 */

import { listRows, saveRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'
import {
  issue,
  loadDocket,
  recordReceipt,
  register,
  updateDocket,
  packetKey,
} from './material-circulation'
import { reconcileExpiryDisputes } from './expiry-reconcile'
import {
  RENEWAL_CASE_STORAGE_KEY,
  SCENARIO,
  createCanonicalCase,
  materialToCopy,
  saveRenewalCase,
  type RenewalCase,
} from './renewal-case'

function upsertRow(key: string, row: EntryRow): void {
  const rows = listRows(key)
  const index = rows.findIndex((item) => Number(item.id) === Number(row.id))
  if (index >= 0) {
    rows[index] = { ...rows[index], ...row }
  } else {
    rows.push(row)
  }
  saveRows(key, rows)
}

/** 把案情中的到期提醒 / 续审同步到标准模块台账，并触发争议对账。 */
export function syncScenarioEntries(c: RenewalCase): void {
  const s = SCENARIO

  upsertRow('expiry', {
    id: s.expiryNoId,
    status: '已核准',
    pending: false,
    abnormal: false,
    文档编号: s.contractId,
    到期日期: s.currentDueDate,
    续约意向: '不续约',
    提醒标识: 'EXPI-HT041-2026-NO',
    经手律师: '周慎',
    登记日期: '2026-11-10',
    备注: '当年首次核准不续约；同一到期日后被续约更正 EXPI-HT041-2026-RENEW-CORR 取代',
  })

  upsertRow('expiry', {
    id: s.expiryRenewId,
    status: '已核准',
    pending: false,
    abnormal: false,
    文档编号: s.contractId,
    到期日期: s.currentDueDate,
    续约意向: `续约（续约更正：新期限至 ${s.newTermEnd}）`,
    提醒标识: 'EXPI-HT041-2026-RENEW-CORR',
    经手律师: '周慎',
    登记日期: '2026-12-09',
    更正对象提醒标识: 'EXPI-HT041-2026-NO',
    备注: `同一到期日的续约更正，取代 EXPI-HT041-2026-NO；新期限续审 ${c.newTermReview.status === '已核准' ? '已经当班核准' : '待值班审核'}`,
  })

  upsertRow('expiry', {
    id: s.expiryNextNoId,
    status: '已核准',
    pending: false,
    abnormal: false,
    文档编号: s.contractId,
    到期日期: s.nextDueDate,
    续约意向: '不续约',
    提醒标识: 'EXPI-HT041-2028-NEXT-NO',
    经手律师: '周慎',
    登记日期: '2026-12-05',
    备注: '下一周期独立核准的不续约，与当年续约更正互不串件',
  })

  const approved = c.newTermReview.status === '已核准'
  upsertRow('approval', {
    id: s.approvalNewTermId,
    status: approved ? '已核准' : '待审读',
    pending: !approved,
    abnormal: false,
    文档编号: s.contractId,
    审批节点: `值班续审：续约新期限至 ${s.newTermEnd}`,
    审批意见: approved ? `当班已核准新期限至 ${s.newTermEnd}` : '待值班审核',
    审批标识: c.newTermReview.id,
    经手律师: '周慎',
    登记日期: '2026-12-09',
    备注: '经办实际开出的对应续审；当班账号可核准',
  })

  // 旧争议现场记录保留为历史（对账会把它撤回并生成更正争议）。
  upsertRow('dispute', {
    id: s.disputeOldId,
    status: '待审读',
    pending: true,
    abnormal: false,
    文档编号: s.contractId,
    争议条款: `合同到期争议-${s.contractId}（${s.currentDueDate} 到期）`,
    当前状态: '续约意向为「不续约」，启动争议程序',
    争议标识: `expiry2dispute-${s.expiryNoId}`,
    经手律师: '周慎',
    登记日期: '2026-11-12',
    备注: `到期提醒#${s.expiryNoId}续约意向否定，自动触发争议；旧不续约通知已实际交付但交付确认超时丢失，争议台误显未交件`,
  })

  reconcileExpiryDisputes()
}

/** 把当年旧通知实件播种进合同材料流转台账（已签发、待回执状态）。 */
export function seedOldNoticeDocket(c: RenewalCase, storage: Storage = localStorage): void {
  const old = c.materials['old-nonrenewal-notice']
  const copy = materialToCopy(old)
  const docket = loadDocket(storage)
  const exists = docket.reviews.some((review) => packetKey(review.packet) === old.reference) ||
    docket.deliveries.some((delivery) => delivery.copy.reference === old.reference)
  if (exists) return
  updateDocket(storage, (current) => {
    const packet = {
      documentId: old.documentId,
      revision: old.revision,
      counterparty: old.recipient,
      sections: old.sections
        .filter((section) => section.scope === '对方可阅')
        .map((section) => ({ id: section.id, text: section.text, format: section.format, scope: section.scope })),
    }
    register(current, packet)
    issue(current, old.reference, old.issuedAt ?? SCENARIO.oldNoticeIssuedAt)
  })
}

/** 续约引擎确认的旧通知回执，同步登记到材料流转台账（摘要口径一致）。 */
export function mirrorOldReceiptToDocket(c: RenewalCase, storage: Storage = localStorage): void {
  if (!c.oldReceipt) return
  try {
    updateDocket(storage, (current) => {
      const delivery = current.deliveries.find((item) => item.copy.reference === c.oldReceipt!.reference)
      if (!delivery) return
      recordReceipt(current, c.oldReceipt!)
    })
  } catch {
    // 流转台账未播种或已归档等情况下不影响续约引擎自身的办结。
  }
}

/** 一次性播种标准案情并同步全部共享台账。 */
export function bootstrapRenewalDesk(storage: Storage = localStorage): RenewalCase {
  const c = createCanonicalCase()
  saveRenewalCase(storage, c)
  syncScenarioEntries(c)
  seedOldNoticeDocket(c, storage)
  return c
}

/** 动作落盘：保存续约案情并把状态同步到工作台台账。 */
export function persistRenewalCase(c: RenewalCase, storage: Storage = localStorage): RenewalCase {
  saveRenewalCase(storage, c)
  syncScenarioEntries(c)
  mirrorOldReceiptToDocket(c, storage)
  return c
}

export { RENEWAL_CASE_STORAGE_KEY }
