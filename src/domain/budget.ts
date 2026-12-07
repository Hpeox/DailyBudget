import { daysInMonth, validDate } from './calendar'
import { dueEntries } from './recurrence'
import type { Entry, Ledger, Rule } from './model'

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
  const base = monthBase(ledger, month, date)
  const started = config !== undefined && month >= config.startMonth
  let carry = started ? config.openingBalance : 0
  let netSpent = 0,
    extraIncome = 0,
    refunds = 0,
    actualIncome = 0,
    todayNet = 0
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
        todayNet += entry.type === 'income' && !entry.planned ? entry.amount : -expense
      }
    }
  }
  const net = extraIncome - netSpent
  const remaining = carry + base + net
  return {
    base,
    dailyBase: base / days,
    todayRemaining: base / days + todayNet,
    available: carry + net + accruedBudget(base, day, days),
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
  const base = monthBase(ledger, month, date)
  const start = ledger.configs.find((item) => item.id === 'budget' && !item.deleted)?.startMonth
  const daily = Array<number>(Number(date.slice(8))).fill(0)
  if (start && month >= start) {
    for (const entry of ledger.entries) {
      if (!entry.deleted && entry.date.startsWith(month) && entry.date <= date) {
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
