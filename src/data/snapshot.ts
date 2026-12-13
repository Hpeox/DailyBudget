import { effectiveDays, emptyLedger, monthlyPlanId, periodId, ruleRevisionId, validDate, validMonth } from '../domain'
import type { Entity, Ledger } from '../domain'

const legacyKeys = ['entries', 'rules', 'tags', 'configs', 'adjustments'] as const
type Collection = Exclude<keyof Ledger, 'schemaVersion'>

const baseFields = ['id', 'deleted', 'createdAt', 'updatedAt']
const targetFields = ['date', 'amount', 'name', 'tagIds', 'closedOn']
const segmentFields = ['start', 'end', 'weekdays', 'amount', 'note', 'stopAfter']
const fields: Record<Collection, string[]> = {
  entries: ['type', 'amount', 'date', 'note', 'tagIds', 'ruleId', 'period', 'planned', 'paymentFor'],
  rules: [
    'ruleId',
    'effectiveMonth',
    'enabled',
    'type',
    'planned',
    'amount',
    'day',
    'note',
    'tagIds',
  ],
  tags: ['name'],
  configs: ['startMonth', 'openingBalance'],
  adjustments: ['month', 'amount'],
  plans: [...targetFields, 'monthly', 'seriesId'],
  wishes: targetFields,
  transfers: ['date', 'wishId', 'amount'],
  allocations: ['date', 'amounts'],
  balances: [...segmentFields, 'history'],
}
const keys = Object.keys(fields) as Collection[]

export function hasRecords(book: Ledger) {
  return keys.some((key) => book[key].length > 0)
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function id(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim()
}
function iso(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value))
    return false
  const time = Date.parse(value)
  return Number.isFinite(time) && new Date(time).toISOString() === value
}
function month(value: unknown): value is string {
  return typeof value === 'string' && validMonth(value)
}
function cents(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value)
}
function positive(value: unknown): value is number {
  return cents(value) && value > 0
}
function date(value: unknown): value is string {
  return typeof value === 'string' && validDate(value)
}
function validSegment(r: Record<string, unknown>): r is Record<string, unknown> & { start: string } {
  return (
    date(r.start) &&
    date(r.end) &&
    r.start <= r.end &&
    typeof r.weekdays === 'boolean' &&
    positive(r.amount) &&
    typeof r.note === 'string' &&
    effectiveDays(r.start, r.end, r.weekdays) > 0 &&
    (r.stopAfter === undefined ||
      (date(r.stopAfter) && r.start <= r.stopAfter && r.stopAfter <= r.end))
  )
}

function validBalance(r: Record<string, unknown>): boolean {
  if (!validSegment(r)) return false
  if (r.history === undefined) return true
  if (!Array.isArray(r.history)) return false
  let previousEnd = ''
  for (const segment of r.history) {
    if (
      !object(segment) ||
      Object.keys(segment).some((key) => !segmentFields.includes(key)) ||
      !validSegment(segment) ||
      !date(segment.stopAfter) ||
      previousEnd >= segment.start
    )
      return false
    previousEnd = segment.stopAfter
  }
  return previousEnd < r.start
}

function validRecord(key: Collection, r: Record<string, unknown>): boolean {
  if (!id(r.id) || !iso(r.createdAt) || !iso(r.updatedAt) || typeof r.deleted !== 'boolean')
    return false
  if (Object.keys(r).some((k) => !baseFields.includes(k) && !fields[key].includes(k))) return false
  switch (key) {
    case 'tags':
      return id(r.name)
    case 'configs':
      return r.id === 'budget' && month(r.startMonth) && cents(r.openingBalance)
    case 'adjustments':
      return month(r.month) && r.id === r.month && cents(r.amount)
    case 'plans':
    case 'wishes':
      return (
        r.id.startsWith(key === 'plans' ? 'plan:' : 'wish:') &&
        id(r.id.slice(5)) &&
        date(r.date) &&
        (r.monthly === undefined || typeof r.monthly === 'boolean') &&
        (r.seriesId === undefined ||
          (id(r.seriesId) && r.date.endsWith('-01') &&
            r.id === monthlyPlanId(r.seriesId, r.date.slice(0, 7)))) &&
        id(r.name) &&
        positive(r.amount) &&
        Array.isArray(r.tagIds) &&
        r.tagIds.every(id) &&
        (r.closedOn === undefined || (date(r.closedOn) && r.closedOn >= r.date))
      )
    case 'transfers':
      return date(r.date) && id(r.wishId) && cents(r.amount) && r.amount !== 0
    case 'allocations':
      return (
        date(r.date) &&
        r.id === 'allocation:' + r.date &&
        object(r.amounts) &&
        Object.values(r.amounts).every(positive)
      )
    case 'balances':
      return validBalance(r)
  }
  if (
    !positive(r.amount) ||
    typeof r.note !== 'string' ||
    !Array.isArray(r.tagIds) ||
    !r.tagIds.every(id)
  )
    return false
  if (key === 'entries') {
    const linked = r.ruleId !== undefined || r.period !== undefined
    if (linked && !(id(r.ruleId) && month(r.period) && r.id === periodId(r.ruleId, r.period)))
      return false
    if (r.planned !== undefined && typeof r.planned !== 'boolean') return false
    if (r.planned && (!linked || r.type !== 'income')) return false
    if (r.paymentFor !== undefined) {
      return (
        id(r.paymentFor) &&
        r.id === 'payment:' + r.paymentFor &&
        r.type === 'expense' &&
        !linked &&
        date(r.date)
      )
    }
    return (
      (r.type === 'expense' || r.type === 'income' || r.type === 'refund') &&
      date(r.date)
    )
  }
  return (
    id(r.ruleId) &&
    month(r.effectiveMonth) &&
    r.id === ruleRevisionId(r.ruleId, r.effectiveMonth) &&
    typeof r.enabled === 'boolean' &&
    typeof r.planned === 'boolean' &&
    (r.type === 'income' || (r.type === 'expense' && !r.planned)) &&
    (r.day === 'last' || (cents(r.day) && r.day >= 1 && r.day <= 31))
  )
}

/** Check links on the combined snapshot as well as on each imported device's copy. */
function validateLinks(book: Ledger, sources: Ledger[] = [book]) {
  const wishes = new Map(book.wishes.map((wish) => [wish.id, wish]))
  const plans = new Map(book.plans.map((plan) => [plan.id, plan]))
  for (const plan of book.plans) {
    if (!plan.seriesId) continue
    const root = plans.get(plan.seriesId)
    if (!root || root.seriesId || root.date >= plan.date)
      throw new Error('每月预算支出缺少有效的起始项目。')
  }
  const requireWish = (wishId: string, date: string) => {
    const wish = wishes.get(wishId)
    if (!wish || wish.date > date) throw new Error('专项资金缺少对应日期的愿望项目。')
  }
  for (const movement of book.transfers) requireWish(movement.wishId, movement.date)
  for (const allocation of book.allocations) {
    for (const wishId of Object.keys(allocation.amounts)) requireWish(wishId, allocation.date)
  }
  for (const entry of book.entries) {
    if (!entry.paymentFor) continue
    const plan = plans.get(entry.paymentFor)
    const target = plan ?? wishes.get(entry.paymentFor)
    if (
      !target ||
      (!plan && target.date > entry.date) ||
      (target.deleted && !entry.deleted) ||
      (plan && plan.date.slice(0, 7) !== entry.date.slice(0, 7))
    ) throw new Error('关联付款缺少有效项目或付款日期超出范围。')
  }
  // A v1 entry could use any ID. Never overwrite it with an unrelated payment.
  // Only explicitly detached expenses may share a plan's payment ID.
  for (const source of sources) {
    const closed = new Set(source.plans.filter((plan) => plan.closedOn).map((plan) => plan.id))
    for (const entry of source.entries) {
      if (entry.paymentFor || !entry.id.startsWith('payment:')) continue
      const targetId = entry.id.slice('payment:'.length)
      if (!plans.has(targetId) && !wishes.has(targetId)) continue
      if (!closed.has(targetId)) {
        throw new Error('付款编号与预算项目冲突，请核对关联后重试。')
      }
    }
  }
}

function validateRecords(value: unknown): asserts value is Ledger {
  if (!object(value) || value.schemaVersion !== 2)
    throw new Error('账本版本不受支持，请检查文件或更新应用。')
  if (Object.keys(value).some((k) => k !== 'schemaVersion' && !keys.some((key) => key === k))) {
    throw new Error('账本包含无法识别的数据字段。')
  }
  for (const key of keys) {
    const rows = value[key]
    if (!Array.isArray(rows)) throw new Error(`账本缺少 ${key} 数据。`)
    const seen = new Set<string>()
    for (const row of rows) {
      if (!object(row) || !validRecord(key, row) || seen.has(row.id as string)) {
        throw new Error(`账本中的 ${key} 记录无效或 ID 重复。`)
      }
      seen.add(row.id as string)
    }
  }
}

export function validateLedger(value: unknown): asserts value is Ledger {
  validateRecords(value)
  validateLinks(value)
}

/** Validate v1 as its own closed format. Never fill in missing or unknown v2 fields. */
export function upgradeLedger(value: unknown): Ledger {
  if (object(value) && value.schemaVersion === 1) {
    if (
      Object.keys(value).some((k) => k !== 'schemaVersion' && !legacyKeys.some((key) => key === k)) ||
      legacyKeys.some((key) => !Array.isArray(value[key])) ||
      (Array.isArray(value.entries) && value.entries.some((e) => object(e) && 'paymentFor' in e))
    ) throw new Error('旧版账本字段不完整或无法识别。')
    const upgraded = { ...emptyLedger(), ...value, schemaVersion: 2 }
    validateLedger(upgraded)
    return upgraded
  }
  validateLedger(value)
  return value
}

export function parseSnapshot(text: string) {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('文件不是有效的 JSON 账本。')
  }
  return { book: upgradeLedger(data), upgraded: object(data) && data.schemaVersion === 1 }
}

export function parseLedger(text: string): Ledger {
  return parseSnapshot(text).book
}

/** Ignore insertion order of object properties; use code-unit comparison on every device. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  if (object(value))
    return (
      '{' +
      Object.keys(value)
        .sort()
        .filter((k) => value[k] !== undefined)
        .map((k) => JSON.stringify(k) + ':' + canonical(value[k]))
        .join(',') +
      '}'
    )
  return JSON.stringify(value)
}

function mergeRows<T extends Entity>(
  left: T[],
  right: T[],
  terminal: (row: T) => boolean = () => false,
): T[] {
  const rows = new Map<string, T>()
  for (const next of [...left, ...right]) {
    const prev = rows.get(next.id)
    // Closing a target is final. A stale edit cannot reopen it after payment detachment.
    if (prev && terminal(prev) !== terminal(next)) {
      if (terminal(next)) rows.set(next.id, next)
      continue
    }
    if (
      !prev ||
      next.updatedAt > prev.updatedAt ||
      (next.updatedAt === prev.updatedAt &&
        (next.deleted !== prev.deleted ? next.deleted : canonical(next) > canonical(prev)))
    ) {
      rows.set(next.id, next)
    }
  }
  return [...rows.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

export function mergeLedgers(left: Ledger, right: Ledger): Ledger {
  const merged: Ledger = {
    schemaVersion: 2,
    entries: mergeRows(left.entries, right.entries),
    tags: mergeRows(left.tags, right.tags),
    rules: mergeRows(left.rules, right.rules),
    configs: mergeRows(left.configs, right.configs),
    adjustments: mergeRows(left.adjustments, right.adjustments),
    plans: mergeRows(left.plans, right.plans, (row) => !!row.closedOn),
    wishes: mergeRows(left.wishes, right.wishes, (row) => !!row.closedOn),
    transfers: mergeRows(left.transfers, right.transfers),
    allocations: mergeRows(left.allocations, right.allocations),
    balances: mergeRows(left.balances, right.balances),
  }
  validateLinks(merged, [left, right])
  return merged
}

export function fingerprint(ledger: Ledger): string {
  return canonical(mergeLedgers(emptyLedger(), ledger))
}
