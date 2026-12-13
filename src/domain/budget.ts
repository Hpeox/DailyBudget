import { daysInMonth, validDate } from './calendar'
import { deductionAt } from './balance'
import { dueEntries, plansForMonth } from './recurrence'
import type { Entry, ExpensePlan, Ledger, Rule } from './model'

/** A rule schedules a release. Only its dated ledger entry contributes to the budget. */
export function monthBudgetParts(ledger: Ledger, month: string, asOf: string) {
  const config = ledger.configs.find((item) => item.id === 'budget' && !item.deleted)
  const started = config && month >= config.startMonth
  const entries = started
    ? ledger.entries.filter((entry) =>
        entry.type === 'income' && entry.planned && !entry.deleted &&
        entry.date.startsWith(month) && entry.date <= asOf
      )
    : []
  const released = entries.reduce((sum, entry) => sum + entry.amount, 0)
  const adjustment = started
    ? (ledger.adjustments.find((item) => !item.deleted && item.month === month)?.amount ?? 0)
    : 0
  return { entries, released, adjustment, base: released + adjustment }
}

export function monthBase(ledger: Ledger, month: string, asOf: string): number {
  return monthBudgetParts(ledger, month, asOf).base
}

function paymentsAt(ledger: Ledger, date: string) {
  const payments = new Map<string, Entry>()
  for (const entry of ledger.entries) {
    if (entry.paymentFor && entry.type === 'expense' && !entry.deleted && entry.date <= date) {
      payments.set(entry.paymentFor, entry)
    }
  }
  return payments
}

function closedAt(item: ExpensePlan, date: string) {
  return item.deleted || (item.closedOn !== undefined && item.closedOn <= date)
}

export function planStates(ledger: Ledger, date: string) {
  const month = date.slice(0, 7)
  const payments = paymentsAt(ledger, date)
  return plansForMonth(ledger, month).flatMap((plan) => {
    const payment = payments.get(plan.id)
    const closed = closedAt(plan, date)
    // A backdated payment takes effect before creation. A cancellation only
    // removes unpaid plans, since a payment can arrive from another device.
    if (!payment && (plan.date > date || closed)) return []
    return [{ plan, payment, closed }]
  })
}

/** Releases can spend earlier savings, never the allocation that is still editable on their date.
 * Replay in event order so an excessive concurrent release cannot consume a later deposit. */
export function wishStates(ledger: Ledger, date: string) {
  const payments = paymentsAt(ledger, date)
  const movements = ledger.transfers
    .filter((row) => !row.deleted && row.date <= date)
    .map(({ date, createdAt, id, wishId, amount }) => ({ date, createdAt, id, wishId, amount }))
  const today: Record<string, number> = {}
  for (const allocation of ledger.allocations) {
    if (allocation.deleted || allocation.date > date) continue
    for (const [wishId, amount] of Object.entries(allocation.amounts)) {
      if (allocation.date === date) today[wishId] = amount
      else movements.push({ date: allocation.date, createdAt: '~', id: allocation.id, wishId, amount })
    }
  }
  movements.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
  const balances = new Map<string, number>()
  const conflicts = new Set<string>()
  for (const { wishId, amount } of movements) {
    const updated = (balances.get(wishId) ?? 0) + amount
    if (updated < 0) conflicts.add(wishId)
    balances.set(wishId, Math.max(0, updated))
  }
  return ledger.wishes.filter((wish) => wish.date <= date).map((wish) => {
    const payment = payments.get(wish.id)
    const closed = closedAt(wish, date)
    const allocated = today[wish.id] ?? 0
    const releasable = payment || closed ? 0 : balances.get(wish.id) ?? 0
    const saved = payment || closed ? 0 : releasable + allocated
    return {
      wish, payment, closed, saved, today: allocated, releasable,
      gap: Math.max(0, wish.amount - saved),
      conflict: conflicts.has(wish.id),
    }
  })
}

function dailyBasis(ledger: Ledger, date: string) {
  const month = date.slice(0, 7)
  const start = ledger.configs.find((item) => item.id === 'budget' && !item.deleted)?.startMonth
  const started = start !== undefined && month >= start
  const regularBase = monthBase(ledger, month, date)
  let reserved = 0
  let paid = 0
  const excluded = new Set<string>()
  if (started) {
    for (const { plan, payment } of planStates(ledger, date)) {
      if (payment) {
        paid += payment.amount
        excluded.add(payment.id)
      } else reserved += plan.amount
    }
  }
  const base = regularBase - reserved - paid
  const dailyBase = base / daysInMonth(month)
  const deduction = started ? deductionAt(ledger, date) : 0
  return { regularBase, base, dailyBase, reserved, excluded, deduction }
}

export function dailyAllowanceAt(ledger: Ledger, date: string, basis = dailyBasis(ledger, date)) {
  return basis.dailyBase - basis.deduction
}

function netExpense(entry: Entry): number {
  if (entry.type === 'expense') return entry.amount
  if (entry.type === 'refund') return -entry.amount
  return 0
}

function accruedBudget(base: number, day: number, days: number) {
  // Keep fractional fen and avoid overflowing a safe integer by multiplying the full base by day.
  return Math.trunc(base / days) * day + ((base % days) * day) / days
}

export interface BudgetMetrics {
  base: number
  regularBase: number
  reserved: number
  earmarked: number
  deduction: number
  dailyNetSpent: number
  dailyBase: number
  todayRemaining: number
  available: number
  remaining: number
  dailySuggested: number
  spent: number
  netSpent: number
  extraIncome: number
  refunds: number
  actualIncome: number
  carry: number
  day: number
  days: number
}

export function budgetAt(ledger: Ledger, date: string): BudgetMetrics {
  if (!validDate(date)) throw new RangeError('日期无效')
  const month = date.slice(0, 7)
  const day = Number(date.slice(8))
  const days = daysInMonth(month)
  const config = ledger.configs.find((item) => item.id === 'budget' && !item.deleted)
  const basis = dailyBasis(ledger, date)
  const { base, regularBase, dailyBase, deduction, reserved, excluded } = basis
  const started = config !== undefined && month >= config.startMonth
  let carry = started ? config.openingBalance : 0
  let netSpent = 0,
    extraIncome = 0,
    refunds = 0,
    actualIncome = 0,
    dailyNetSpent = 0,
    dailyExtra = 0
  if (started) {
    for (const adjustment of ledger.adjustments) {
      if (
        !adjustment.deleted &&
        adjustment.month >= config.startMonth &&
        adjustment.month < month
      ) {
        carry += adjustment.amount
      }
    }
    for (const entry of ledger.entries) {
      if (entry.deleted || entry.date > date || entry.date.slice(0, 7) < config.startMonth) continue
      const expense = netExpense(entry)
      if (entry.date.slice(0, 7) < month) {
        // Past months are settled: released income and extra income both carry exactly once.
        carry += entry.type === 'income' ? entry.amount : -expense
        continue
      }
      netSpent += expense
      if (entry.type === 'refund') refunds += entry.amount
      if (entry.type === 'income') {
        actualIncome += entry.amount
        if (!entry.planned) extraIncome += entry.amount
      }
      if (entry.date === date) {
        if (!excluded.has(entry.id)) dailyNetSpent += expense
        if (entry.type === 'income' && !entry.planned) dailyExtra += entry.amount
      }
    }
  }
  // Carry is raw: expired estimates never roll over, and outstanding wishes are held just once.
  const earmarked = started ? wishStates(ledger, date).reduce((sum, row) => sum + row.saved, 0) : 0
  const remaining = carry + regularBase + extraIncome - netSpent - reserved - earmarked
  return {
    base,
    regularBase,
    reserved,
    earmarked,
    deduction,
    dailyNetSpent,
    dailyBase,
    todayRemaining: dailyAllowanceAt(ledger, date, basis) + dailyExtra - dailyNetSpent,
    available: remaining - base + accruedBudget(base, day, days),
    remaining,
    dailySuggested: remaining / (days - day + 1),
    spent: netSpent + refunds,
    netSpent,
    extraIncome,
    refunds,
    actualIncome,
    carry,
    day,
    days,
  }
}

export function trendFor(ledger: Ledger, date: string) {
  if (!validDate(date)) throw new RangeError('日期无效')
  const month = date.slice(0, 7)
  const days = daysInMonth(month)
  // Use the budget released at the cutoff for every point in this month's reference curve.
  const { base, excluded } = dailyBasis(ledger, date)
  const start = ledger.configs.find((item) => item.id === 'budget' && !item.deleted)?.startMonth
  const daily = Array<number>(Number(date.slice(8))).fill(0)
  if (start && month >= start) {
    for (const entry of ledger.entries) {
      if (!entry.deleted && !excluded.has(entry.id) && entry.date.startsWith(month) && entry.date <= date) {
        daily[Number(entry.date.slice(8)) - 1] += netExpense(entry)
      }
    }
  }

  let netSpent = 0
  return daily.map((expense, index) => {
    const day = index + 1
    const reference = accruedBudget(base, day, days)
    netSpent += expense
    return { day, netSpent, reference, surplus: reference - netSpent }
  })
}

/** Simulate a single save including historical edits and due recurring occurrences. */
export function previewBudget(
  ledger: Ledger,
  entry: Entry,
  today: string,
  rule?: Rule,
): BudgetMetrics {
  const simulated = {
    ...ledger,
    entries: [...ledger.entries.filter((item) => item.id !== entry.id), entry],
    rules: rule ? [...ledger.rules.filter((item) => item.id !== rule.id), rule] : ledger.rules,
  }
  simulated.entries.push(...dueEntries(simulated, today))
  return budgetAt(simulated, today)
}
