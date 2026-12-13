import { addDays } from './balance'
import { budgetAt, dailyAllowanceAt, wishStates } from './budget'
import { entity, nextTimestamp, type Ledger } from './model'

function yesterdaySurplus(book: Ledger, day: string) {
  const yesterday = addDays(day, -1)
  if (!yesterday || !book.configs.some(c => !c.deleted && c.startMonth <= yesterday.slice(0, 7))) return 0
  const { dailyNetSpent } = budgetAt(book, yesterday)
  return Math.max(0, Math.floor(dailyAllowanceAt(book, yesterday)) - dailyNetSpent)
}

export function savingsAt(book: Ledger, day: string) {
  const { base, remaining, days, day: ordinal } = budgetAt(book, day)
  const count = days - ordinal + 1
  // Keep a full day for today. Round the protection up once, after multiplying.
  const positive = Math.max(0, base)
  const protection = Math.floor(positive / days) * count + Math.ceil((positive % days) * count / days)
  const room = remaining - protection
  const totalCap = Math.max(0, room)
  const wishes = wishStates(book, day)
  const amounts = book.allocations.find(row => !row.deleted && row.date === day)?.amounts ?? {}
  const allocated = Object.values(amounts).reduce((sum, value) => sum + value, 0)
  const locked = wishes.reduce((sum, row) => sum + (row.closed || row.payment ? row.today : 0), 0)
  const surplus = yesterdaySurplus(book, day)
  const savingCap = Math.min(totalCap, Math.max(0, surplus - allocated))
  // Locked money has already been settled. Only restore editable allocations to free funds.
  const restoredCap = Math.max(0, room + allocated - locked)
  const fullCap = Math.min(surplus, restoredCap + locked)
  const overLimit = allocated > fullCap || wishes.some(row =>
    row.saved > row.wish.amount || (row.saved > 0 && room < 0))
  return {
    wishes, totalCap, ordinaryCap: overLimit ? 0 : totalCap - savingCap,
    savingCap, surplus, allocated, fullCap, amounts, locked, overLimit,
  }
}

export function savingStep(cap: number) {
  if (cap <= 1000) return 100
  if (cap <= 5000) return 500
  if (cap <= 10000) return 1000
  if (cap <= 20000) return 2000
  return 5000
}

export function increaseSaving(current: number, step: number, remaining: number, gap: number) {
  return current + Math.max(0, Math.min(step, remaining, gap))
}

function checkDay(book: Ledger, date: string, today: string) {
  if (today !== date) throw Error('日期已切换，请重新进入。')
  if (!book.configs.some(config => !config.deleted && config.startMonth <= date.slice(0, 7)))
    throw Error('请检查预算起始月份。')
}

export function transferFunds(book: Ledger, wishId: string, amount: number, date: string, today: string, id: string): Ledger {
  checkDay(book, date, today)
  if (!Number.isSafeInteger(amount) || !amount) throw Error('划转金额无效。')
  const previous = book.transfers.find(row => row.id === id)
  if (previous) {
    if (previous.wishId === wishId && previous.date === date && amount === previous.amount) return book
    throw Error('该笔划转已保存，请重新进入。')
  }
  const caps = savingsAt(book, date)
  const state = caps.wishes.find(row => row.wish.id === wishId)
  if (!state || state.payment || state.closed) throw Error('愿望已结算。')
  if (amount > Math.min(caps.ordinaryCap, state.gap) || -amount > state.releasable)
    throw Error('划转超过可用额度或目标缺口。')
  const latest = book.transfers.reduce((stamp, row) =>
    row.wishId === wishId && row.date === date && row.createdAt > stamp ? row.createdAt : stamp, '')
  const transfer = { ...entity(id, nextTimestamp(latest || undefined)), date, amount, wishId }
  return { ...book, transfers: [...book.transfers, transfer] }
}

export function saveAllocation(book: Ledger, draft: Record<string, number>, date: string, today: string): Ledger {
  checkDay(book, date, today)
  const caps = savingsAt(book, date)
  const amounts: Record<string, number> = {}
  let total = 0
  let increased = false
  const targets = new Map(caps.wishes.map(row => [row.wish.id, row]))
  for (const [id, value] of Object.entries(draft)) {
    const state = targets.get(id)
    if (!state || !Number.isSafeInteger(value) || value < 0) throw Error('愿望或分配金额无效。')
    if (value > state.today) {
      increased = true
      if (value + state.releasable > state.wish.amount) throw Error('分配超过目标缺口。')
    }
    if (value) amounts[id] = value
    total += value
  }
  for (const row of caps.wishes) {
    if ((row.payment || row.closed) && (amounts[row.wish.id] ?? 0) !== row.today)
      throw Error('已结算的分配已锁定，请重新进入。')
  }
  if (increased && (total > caps.fullCap ||
      caps.wishes.some(row => row.releasable + (amounts[row.wish.id] ?? 0) > row.wish.amount)))
    throw Error('超过今日可分配盈余或目标缺口。')
  if (!increased && total === caps.allocated) return book
  const id = 'allocation:' + date
  const previous = book.allocations.find(row => row.id === id)
  const stamp = nextTimestamp(previous?.updatedAt)
  const row = { ...entity(id, previous?.createdAt ?? stamp), updatedAt: stamp, date, amounts }
  return { ...book, allocations: [...book.allocations.filter(item => item.id !== id), row] }
}
