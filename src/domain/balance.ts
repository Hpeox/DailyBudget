import { validDate } from './calendar'
import { entity, nextTimestamp, type BalancePlan, type BalanceSegment, type Ledger } from './model'

export type BalanceDraft = Omit<BalanceSegment, 'stopAfter'>
type Schedule = BalanceDraft & { stopAfter?: string }

// The inputs already represent local calendar days. Use UTC ordinals so DST never
// changes the distance between them, even when a day is only 23 hours long.
const dayMs = 86400000
export function addDays(date: string, offset: number): string {
  if (!validDate(date) || !Number.isSafeInteger(offset)) return ''
  const result = new Date(Date.parse(date) + offset * dayMs)
  const year = result.getUTCFullYear()
  return year >= 1000 && year <= 9999 ? result.toISOString().slice(0, 10) : ''
}

function mondayIndex(date: string) {
  return (new Date(date).getUTCDay() + 6) % 7
}

export function effectiveDays(start: string, end: string, weekdays: boolean): number {
  if (!validDate(start) || !validDate(end) || end < start) return 0
  const span = (Date.parse(end) - Date.parse(start)) / dayMs + 1
  if (!weekdays) return span
  let count = Math.floor(span / 7) * 5
  const first = mondayIndex(start)
  for (let i = 0; i < span % 7; i++) {
    if ((first + i) % 7 < 5) count++
  }
  return count
}

/** Last included day if the target count is edited, retaining the chosen start. */
export function balanceEnd(start: string, count: number, weekdays: boolean): string {
  if (!validDate(start) || !Number.isSafeInteger(count) || count < 1) return ''
  if (!weekdays) return addDays(start, count - 1)
  const first = mondayIndex(start)
  const skipWeekend = first >= 5 ? 7 - first : 0
  const weekends = Math.floor(((first + skipWeekend) % 7 + count - 1) / 5)
  return addDays(start, skipWeekend + count - 1 + weekends * 2)
}

/** Keep the original denominator even after stopping the segment. */
export function balanceThrough(segment: Schedule, date: string): number {
  const { start, end, weekdays, amount, stopAfter } = segment
  const cutoff = stopAfter && stopAfter < date ? stopAfter : date
  const count = effectiveDays(start, end, weekdays)
  if (!count || cutoff < start) return 0
  if (cutoff >= end) return amount
  const reached = effectiveDays(start, cutoff, weekdays)
  return Math.floor(amount / count) * reached + Math.min(amount % count, reached)
}

export function balanceDeduction(segment: Schedule, date: string): number {
  const { start, end, weekdays, amount, stopAfter } = segment
  if (date < start || date > (stopAfter ?? end) || (weekdays && mondayIndex(date) >= 5)) return 0
  const count = effectiveDays(start, end, weekdays)
  const position = effectiveDays(start, date, weekdays)
  if (!count || !position) return 0
  return Math.floor(amount / count) + (position <= amount % count ? 1 : 0)
}

export function deductionAt(ledger: Ledger, date: string): number {
  let deduction = 0
  for (const plan of ledger.balances) {
    if (plan.deleted) continue
    const segment = date >= plan.start ? plan : plan.history?.find((item) => date <= item.stopAfter)
    if (segment) deduction += balanceDeduction(segment, date)
  }
  return deduction
}

/** A plan and all its frozen segments share one LWW identity. Competing edits
 * cannot leave a second independent successor running after the plan stops. */
export function changeBalance(
  ledger: Ledger,
  today: string,
  id: string,
  draft: BalanceDraft | null,
  original?: BalancePlan,
): Ledger {
  const previous = ledger.balances.find((row) => row.id === id)
  if (JSON.stringify(previous) !== JSON.stringify(original) || previous?.deleted) {
    throw Error('平账计划已变更，请重新打开。')
  }
  if (!validDate(today) || !ledger.configs.some((c) => !c.deleted && today.slice(0, 7) >= c.startMonth)) {
    throw Error('请检查预算起始月份。')
  }
  const applied = previous ? balanceThrough(previous, today) : 0
  if (previous && (previous.stopAfter || applied >= previous.amount)) {
    throw Error('此计划已结束。')
  }
  const history = [...(previous?.history ?? [])]
  if (previous && applied > 0) {
    const { start, end, weekdays, amount, note } = previous
    history.push({ start, end, weekdays, amount, note, stopAfter: today })
  }
  const stamp = nextTimestamp(previous?.updatedAt)
  const metadata = { ...entity(id, previous?.createdAt ?? stamp), updatedAt: stamp }
  let plan: BalancePlan
  if (draft) {
    if (!Number.isSafeInteger(draft.amount) || draft.amount <= 0) throw Error('请输入正数金额。')
    const { start, end, weekdays, amount, note } = draft
    if (
      start < today ||
      start <= (history.at(-1)?.stopAfter ?? '') ||
      !effectiveDays(start, end, weekdays)
    ) {
      throw Error('请选择有效日期，已执行的日期无法修改。')
    }
    plan = { ...metadata, start, end, weekdays, amount, note, history }
  } else {
    if (!previous) throw Error('找不到平账计划。')
    const last = history.pop()
    plan = last
      ? { ...metadata, ...last, history }
      : { ...previous, updatedAt: stamp, deleted: true }
  }
  return { ...ledger, balances: [...ledger.balances.filter((row) => row.id !== id), plan] }
}
