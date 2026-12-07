/** Local calendar dates use YYYY-MM-DD, months use YYYY-MM. Money is integer fen. */
export interface Entity {
  id: string
  createdAt: string
  updatedAt: string
  deleted: boolean
}

export type EntryType = 'expense' | 'income' | 'refund'
export interface Entry extends Entity {
  type: EntryType
  amount: number
  date: string
  note: string
  tagIds: string[]
  ruleId?: string
  period?: string
  planned?: boolean
}

export interface Tag extends Entity {
  name: string
}

/** One immutable-effective revision per rule and month. A disabled revision ends the schedule. */
export interface Rule extends Entity {
  ruleId: string
  effectiveMonth: string
  enabled: boolean
  type: 'expense' | 'income'
  planned: boolean
  amount: number
  day: number | 'last'
  note: string
  tagIds: string[]
}

/** The single settings record has id 'budget'. */
export interface BudgetConfig extends Entity {
  startMonth: string
  openingBalance: number
}

/** id = month. Adjustment is a signed delta on top of regular income plans. */
export interface Adjustment extends Entity {
  month: string
  amount: number
}

export interface Ledger {
  schemaVersion: 1
  entries: Entry[]
  rules: Rule[]
  tags: Tag[]
  configs: BudgetConfig[]
  adjustments: Adjustment[]
}

export function emptyLedger(): Ledger {
  return { schemaVersion: 1, entries: [], rules: [], tags: [], configs: [], adjustments: [] }
}

export function entity(id: string, now = new Date().toISOString()): Entity {
  return { id, createdAt: now, updatedAt: now, deleted: false }
}

/** An explicit local edit must outrank the version it replaced, even with clock skew. */
export function nextTimestamp(previous?: string): string {
  return new Date(Math.max(Date.now(), previous ? Date.parse(previous) + 1 : 0)).toISOString()
}
