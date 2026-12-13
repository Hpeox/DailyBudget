import { validDate } from './calendar'
import { wishStates } from './budget'
import { nextTimestamp, type Entry, type ExpensePlan, type Ledger } from './model'

export function findTarget(book: Ledger, id: string) {
  const rows = id.startsWith('plan:') ? book.plans : book.wishes
  return rows.find(row => row.id === id && !row.deleted)
}

export function assertTarget(book: Ledger, target: ExpensePlan, today: string) {
  const current = findTarget(book, target.id)
  const start = book.configs.find(c => !c.deleted)?.startMonth
  if (!start || target.date.slice(0, 7) < start || target.date > today)
    throw Error('请检查预算起点和项目日期。')
  if (!current || current.updatedAt !== target.updatedAt || current.name !== target.name ||
      current.amount !== target.amount || current.closedOn !== target.closedOn ||
      JSON.stringify(current.tagIds) !== JSON.stringify(target.tagIds))
    throw Error('项目已变更，请重新打开。')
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
  return { ...book, [key]: [...book[key].filter(item => item.id !== target.id), row] }
}

export function paymentDateError(target: ExpensePlan, date: string, today: string) {
  if (!validDate(date) || date < target.date || date > today)
    return '付款日期须在项目创建日与今天之间。'
  if (target.id.startsWith('plan:') && !date.startsWith(target.date.slice(0, 7)))
    return '支付日期须在计划所属月份，跨月请在新月份重建。'
  return ''
}

export function checkPayment(book: Ledger, target: ExpensePlan, entry: Entry, today: string) {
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
}

export function detachPayment(book: Ledger, plan: ExpensePlan, entry: Entry, today: string) {
  assertTarget(book, plan, today)
  const current = book.entries.find(e => e.id === entry.id)
  if (!plan.id.startsWith('plan:') || !current || current.deleted || current.paymentFor !== plan.id ||
      current.updatedAt !== entry.updatedAt || current.amount !== entry.amount || current.date !== entry.date)
    throw Error('账单已变更，请重新打开。')
  const detached = { ...current, updatedAt: nextTimestamp(current.updatedAt) }
  delete detached.paymentFor
  return {
    ...book,
    plans: book.plans.map(item => item.id === plan.id
      ? { ...item, closedOn: entry.date, updatedAt: nextTimestamp(item.updatedAt) } : item),
    entries: book.entries.map(item => item.id === current.id ? detached : item),
  }
}
