import { addMonths, daysInMonth, validDate } from './calendar'
import { activeRules, dueEntries } from './recurrence'
import type { Entry, Ledger, Rule } from './model'

export function monthBase(ledger: Ledger, month: string): number {
  const config = ledger.configs.find((item) => item.id === 'budget' && !item.deleted)
  if (!config || month < config.startMonth) return 0
  const planned = activeRules(ledger, month).reduce((sum, r) => sum + (r.planned ? r.amount : 0), 0)
  const adjustment = ledger.adjustments.find((item) => !item.deleted && item.month === month)
  return planned + (adjustment?.amount ?? 0)
}

/** A planned income occurrence documents receipt. It does not increase the budget again. */
function budgetEffect(entry: Entry): number {
  if (entry.type === 'expense') return -entry.amount
  if (entry.type === 'income' && entry.planned) return 0
  return entry.amount
}

export interface BudgetMetrics {
  base: number
  dailyBase: number
  todayRemaining: number
  available: number
  remaining: number
  dailySuggested: number
  spent: number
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
  const base = monthBase(ledger, month)
  const started = config !== undefined && month >= config.startMonth
  let carry = started ? config.openingBalance : 0
  let spent = 0,
    extraIncome = 0,
    refunds = 0,
    actualIncome = 0,
    todayNet = 0
  if (started) {
    for (let past = config.startMonth; past < month; past = addMonths(past, 1)) {
      carry += monthBase(ledger, past)
    }
    for (const entry of ledger.entries) {
      if (entry.deleted || entry.date > date || entry.date.slice(0, 7) < config.startMonth) continue
      if (entry.date.slice(0, 7) < month) {
        carry += budgetEffect(entry)
        continue
      }
      if (entry.type === 'expense') spent += entry.amount
      if (entry.type === 'refund') refunds += entry.amount
      if (entry.type === 'income') {
        actualIncome += entry.amount
        if (!entry.planned) extraIncome += entry.amount
      }
      if (entry.date === date) todayNet += budgetEffect(entry)
    }
  }
  const net = extraIncome + refunds - spent
  const remaining = carry + base + net
  return {
    base,
    dailyBase: base / days,
    todayRemaining: base / days + todayNet,
    available: carry + net + (day * base) / days,
    remaining,
    dailySuggested: remaining / (days - day + 1),
    spent,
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
  const base = monthBase(ledger, month)
  const start = ledger.configs.find((item) => item.id === 'budget' && !item.deleted)?.startMonth
  const daily = Array<number>(Number(date.slice(8))).fill(0)
  if (start && month >= start) {
    for (const entry of ledger.entries) {
      if (
        entry.type === 'expense' &&
        !entry.deleted &&
        entry.date.startsWith(month) &&
        entry.date <= date
      ) {
        daily[Number(entry.date.slice(8)) - 1] += entry.amount
      }
    }
  }

  // Keep the remainder to avoid rounding the daily budget or multiplying a large base by 31.
  const wholeFenPerDay = Math.trunc(base / days)
  const remainder = base % days
  let spent = 0
  return daily.map((expense, index) => {
    const day = index + 1
    const reference = wholeFenPerDay * day + (remainder * day) / days
    spent += expense
    return { day, spent, reference, surplus: reference - spent }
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
