import { validDate } from './calendar'
import { wishStates } from './budget'
import { plansForMonth } from './recurrence'
import { nextTimestamp, type Entry, type ExpensePlan, type Ledger } from './model'

export function findTarget(book: Ledger, id: string) {
  const rows = id.startsWith('plan:') ? book.plans : book.wishes
  return rows.find(row => row.id === id && !row.deleted)
}

export function assertTarget(book: Ledger, target: ExpensePlan, today: string) {
  const current = target.seriesId
    ? plansForMonth(book, target.date.slice(0, 7)).find(plan => plan.id === target.id)
    : findTarget(book, target.id)
  const start = book.configs.find(c => !c.deleted)?.startMonth
  if (!start || target.date.slice(0, 7) < start || target.date > today)
    throw Error('请检查预算起点和项目日期。')
  if (!current || current.deleted || current.updatedAt !== target.updatedAt || current.name !== target.name ||
      current.monthly !== target.monthly || current.seriesId !== target.seriesId ||
      current.amount !== target.amount || current.closedOn !== target.closedOn ||
      JSON.stringify(current.tagIds) !== JSON.stringify(target.tagIds))
    throw Error('项目已变更，请重新打开。')
}

/** A paid plan can change its future schedule without touching the actual bill. */
export function toggleMonthly(book: Ledger, plan: ExpensePlan, today: string): Ledger {
  assertTarget(book, plan, today)
  if (!plan.id.startsWith('plan:') || plan.closedOn || !plan.date.startsWith(today.slice(0, 7)))
    throw Error('只能调整本月有效计划。')
  const row = { ...plan, monthly: !plan.monthly, updatedAt: nextTimestamp(plan.updatedAt) }
  return { ...book, plans: [...book.plans.filter(item => item.id !== plan.id), row] }
}

export function saveTarget(book: Ledger, target: ExpensePlan, today: string, original?: ExpensePlan) {
  const isPlan = target.id.startsWith('plan:')
  if (original) {
    assertTarget(book, original, today)
    if (target.id !== original.id || target.date !== original.date || original.closedOn)
      throw Error('无法修改已结束的项目。')
  } else if (findTarget(book, target.id) || target.date !== today ||
             !book.configs.some(c => !c.deleted && c.startMonth <= today.slice(0, 7))) {
    throw Error('请检查预算起点或重新创建项目。')
  }
  if (book.entries.some(e => e.paymentFor === target.id && !e.deleted))
    throw Error('已经付款，请打开关联账单。')
  if (isPlan && !target.date.startsWith(today.slice(0, 7)))
    throw Error('计划已到期，请在本月重新创建。')
  if (!target.name.trim() || !Number.isSafeInteger(target.amount) || target.amount <= 0)
    throw Error('请输入名称和有效金额。')
  if (original && !isPlan && target.amount < original.amount) {
    const state = wishStates(book, today).find(row => row.wish.id === target.id)
    if (state && state.saved > target.amount) throw Error('目标低于已攒金额，请先划回超出部分。')
  }
  const key = isPlan ? 'plans' : 'wishes'
  const row = { ...target, updatedAt: nextTimestamp(original?.updatedAt) }
  if (isPlan && row.closedOn && row.monthly) row.monthly = false
  return { ...book, [key]: [...book[key].filter(item => item.id !== target.id), row] }
}

export function paymentDateError(target: ExpensePlan, date: string, today: string) {
  if (!validDate(date)) return '请选择有效日期。'
  if (target.id.startsWith('plan:')) {
    if (!date.startsWith(target.date.slice(0, 7)))
      return '支付日期须在计划所属月份，跨月请在新月份重建。'
  } else if (date < target.date || date > today) {
    return '愿望购买日期须在项目创建日与今天之间。'
  }
  return ''
}

export function checkPayment(book: Ledger, target: ExpensePlan, entry: Entry, today: string): Ledger {
  assertTarget(book, target, today)
  const error = paymentDateError(target, entry.date, today)
  if (error) throw Error(error)
  const existing = book.entries.find(e => e.id === 'payment:' + target.id)
  if (entry.type !== 'expense' || entry.paymentFor !== target.id || entry.id !== 'payment:' + target.id ||
      (existing && existing.paymentFor !== target.id))
    throw Error('关联账单已变更，请重新打开。')
  if (!existing || existing.deleted) {
    if (target.closedOn || (target.id.startsWith('plan:') && !target.date.startsWith(today.slice(0, 7))))
      throw Error('项目已结束，无法再次付款。')
  }
  // Persist the derived occurrence in the same transaction as its first payment.
  if (target.seriesId && !book.plans.some(plan => plan.id === target.id))
    return { ...book, plans: [...book.plans, target] }
  return book
}

export function detachPayment(book: Ledger, plan: ExpensePlan, entry: Entry, today: string) {
  assertTarget(book, plan, today)
  const current = book.entries.find(e => e.id === entry.id)
  if (!plan.id.startsWith('plan:') || !current || current.deleted || current.paymentFor !== plan.id ||
      current.updatedAt !== entry.updatedAt || current.amount !== entry.amount || current.date !== entry.date)
    throw Error('账单已变更，请重新打开。')
  const detached = { ...current, updatedAt: nextTimestamp(current.updatedAt) }
  delete detached.paymentFor
  // End the reservation at payment, bounded by the days the plan actually existed.
  const closedOn = entry.date < plan.date ? plan.date : entry.date > today ? today : entry.date
  return {
    ...book,
    plans: book.plans.map(item => item.id === plan.id
      ? { ...item, closedOn, updatedAt: nextTimestamp(item.updatedAt) } : item),
    entries: book.entries.map(item => item.id === current.id ? detached : item),
  }
}
