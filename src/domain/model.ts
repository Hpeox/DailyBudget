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
  paymentFor?: string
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

/** Local creation and cancellation dates delimit the reservation. Payment lives on Entry. */
export interface ExpensePlan extends Entity {
  date: string
  name: string
  amount: number
  tagIds: string[]
  closedOn?: string
  monthly?: boolean
  seriesId?: string
}

export type Wish = ExpensePlan

/** Signed movement to a wish. A negative amount releases previously reserved funds. */
export interface Transfer extends Entity {
  date: string
  wishId: string
  amount: number
}

/** One LWW record per local day, including an empty mapping after clearing. */
export interface Allocation extends Entity {
  date: string
  amounts: Record<string, number>
}

export interface BalanceSegment {
  start: string
  end: string
  weekdays: boolean
  amount: number
  note: string
  stopAfter: string
}

export interface BalancePlan extends Entity, Omit<BalanceSegment, 'stopAfter'> {
  stopAfter?: string
  history?: BalanceSegment[]
}

export interface Ledger {
  schemaVersion: 2
  entries: Entry[]
  rules: Rule[]
  tags: Tag[]
  configs: BudgetConfig[]
  adjustments: Adjustment[]
  plans: ExpensePlan[]
  wishes: Wish[]
  transfers: Transfer[]
  allocations: Allocation[]
  balances: BalancePlan[]
}

export function emptyLedger(): Ledger {
  return {
    schemaVersion: 2,
    entries: [], rules: [], tags: [], configs: [], adjustments: [],
    plans: [], wishes: [], transfers: [], allocations: [], balances: [],
  }
}

export function entity(id: string, now = new Date().toISOString()): Entity {
  return { id, createdAt: now, updatedAt: now, deleted: false }
}

/** An explicit local edit must outrank the version it replaced, even with clock skew. */
export function nextTimestamp(previous?: string): string {
  return new Date(Math.max(Date.now(), previous ? Date.parse(previous) + 1 : 0)).toISOString()
}
