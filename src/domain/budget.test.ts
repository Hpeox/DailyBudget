import { describe, expect, it } from 'vitest'
import {
  aaShare,
  addMonths,
  budgetAt,
  daysInMonth,
  deleteRuleFromMonth,
  dueEntries,
  emptyLedger,
  entity,
  formatMoney,
  monthBase,
  occurrenceDate,
  parseMoney,
  periodId,
  previewBudget,
  ruleRevisionId,
  todayLocal,
  trendFor,
  validDate,
  type Entry,
  type Ledger,
  type Rule,
} from './index'

const stamp = '2024-01-01T00:00:00.000Z'
function book(month: string, openingBalance = 0): Ledger {
  return {
    ...emptyLedger(),
    configs: [{ ...entity('budget', stamp), startMonth: month, openingBalance }],
  }
}
function entry(id: string, date: string, amount: number, type: Entry['type'] = 'expense'): Entry {
  return { ...entity(id, stamp), date, amount, type, tagIds: [], note: '' }
}
function plan(ruleId: string, effectiveMonth: string, amount: number, day: Rule['day']): Rule {
  return {
    ...entity(ruleRevisionId(ruleId, effectiveMonth), stamp),
    ruleId,
    effectiveMonth,
    amount,
    day,
    enabled: true,
    type: 'income',
    planned: true,
    tagIds: [],
    note: '',
  }
}

describe('自然日与整数分', () => {
  it.each([
    ['2024-02', 29],
    ['2023-02', 28],
    ['1900-02', 28],
    ['2000-02', 29],
    ['2024-04', 30],
    ['2024-01', 31],
  ] as const)('%s 有 %i 天且不按天累积舍入', (month, n) => {
    const ledger = book(month)
    ledger.rules.push(plan('budget', month, 10001, 'last'))
    expect(daysInMonth(month)).toBe(n)
    expect(budgetAt(ledger, month + '-01')).toMatchObject({
      dailyBase: 10001 / n,
      available: 10001 / n,
      todayRemaining: 10001 / n,
      remaining: 10001,
      dailySuggested: 10001 / n,
    })
    expect(budgetAt(ledger, occurrenceDate(month, 'last'))).toMatchObject({
      available: 10001,
      dailySuggested: 10001,
      remaining: 10001,
    })
  })
  it('uses local calendar fields and validates both year boundaries and leap days', () => {
    expect(todayLocal(new Date(2024, 1, 29, 0, 1))).toBe('2024-02-29')
    expect(addMonths('2024-01', -1)).toBe('2023-12')
    expect(addMonths('2023-12', 2)).toBe('2024-02')
    expect(validDate('2023-02-29')).toBe(false)
    expect(validDate('2024-02-29')).toBe(true)
    expect(validDate('2024-03-00')).toBe(false)
    expect(validDate('2024-3-2')).toBe(false)
  })
  it('parses text as exact fen and rounds only the display', () => {
    expect(parseMoney('19.99')).toBe(1999)
    expect(parseMoney('-0.10', true)).toBe(-10)
    for (const invalid of ['', '.1', '2.123', '1e3', '-1', 'Infinity', '1000000000000000']) {
      expect(parseMoney(invalid)).toBeNull()
    }
    expect(formatMoney(-0.2)).toBe('0.00')
    expect(formatMoney(-0.5)).toBe('-0.01')
    expect(formatMoney(Number.MAX_SAFE_INTEGER)).toBe('90,071,992,547,409.91')
  })
  it('splits only the shared portion and rounds to the nearest fen', () => {
    expect(aaShare(14000, 3, 1000)).toBe(5333)
    expect(aaShare(14000, 3, 0, 1000)).toBe(4333)
    expect(aaShare(1, 2)).toBe(1)
    expect(aaShare(1, 3)).toBe(0)
    expect(aaShare(120, 3, 70, 50)).toBe(70)
  })
  it.each([
    [100, 0, 0, 0],
    [100, 2.1, 0, 0],
    [100, -1, 0, 0],
    [-1, 1, 0, 0],
    [100, 2, -1, 0],
    [100, 2, 0, -1],
    [100, 2, 60, 60],
    [1.2, 2, 0, 0],
  ])('rejects invalid AA values %i %i %i %i', (total, n, self, other) => {
    expect(() => aaShare(total, n, self, other)).toThrow(RangeError)
  })
})

describe('按自然月动态计算预算', () => {
  it('matches the 2500 yuan acceptance case before and after an extra receipt', () => {
    const ledger = book('2024-04')
    ledger.rules.push(plan('first', '2024-04', 200000, 1), plan('last', '2024-04', 50000, 'last'))
    const day = '2024-04-10'
    ledger.entries.push(
      entry('early', '2024-04-03', 60000),
      entry('now', day, 5000),
      entry('future', '2024-04-11', 30000),
      ...dueEntries(ledger, day),
    )
    const before = budgetAt(ledger, day)
    expect(before.actualIncome).toBe(200000)
    expect(
      [
        before.dailyBase,
        before.todayRemaining,
        before.available,
        before.remaining,
        before.dailySuggested,
      ].map(formatMoney),
    ).toEqual(['83.33', '33.33', '183.33', '1,850.00', '88.10'])
    ledger.entries.push(entry('extra', day, 10000, 'income'))
    const after = budgetAt(ledger, day)
    expect(
      [after.dailyBase, after.available, after.remaining, after.dailySuggested].map(formatMoney),
    ).toEqual(['83.33', '283.33', '1,950.00', '92.86'])
    ledger.entries.push(...dueEntries(ledger, '2024-04-30'))
    expect(budgetAt(ledger, '2024-04-30')).toMatchObject({
      actualIncome: 260000,
      extraIncome: 10000,
      remaining: 165000,
      spent: 95000,
    })
  })
  it('allows a manual receipt of a plan, a one-month correction and a future plan revision', () => {
    const ledger = book('2024-04')
    ledger.rules.push(
      plan('salary', '2024-04', 70000, 'last'),
      plan('salary', '2024-06', 80000, 15),
    )
    ledger.entries.push({
      ...entry(periodId('salary', '2024-04'), '2024-04-20', 65000, 'income'),
      ruleId: 'salary',
      period: '2024-04',
      planned: true,
    })
    ledger.adjustments.push({ ...entity('2024-04', stamp), month: '2024-04', amount: -5000 })
    expect(dueEntries(ledger, '2024-04-30')).toEqual([])
    expect(budgetAt(ledger, '2024-04-30')).toMatchObject({ available: 65000, actualIncome: 65000 })
    expect(monthBase(ledger, '2024-05')).toBe(70000)
    expect(monthBase(ledger, '2024-06')).toBe(80000)
  })
  it('carries positive and negative balances, recomputing from edited or deleted history', () => {
    const ledger = book('2024-02', -2500)
    ledger.rules.push(plan('regular', '2023-01', 29000, 15))
    const expense = entry('spent', '2024-02-10', 30000)
    ledger.entries.push(
      expense,
      entry('before', '2024-01-10', 90000),
      entry('refund', '2024-03-01', 500, 'refund'),
    )
    expect(budgetAt(ledger, '2024-01-31')).toMatchObject({ base: 0, carry: 0, available: 0 })
    expect(budgetAt(ledger, '2024-02-29')).toMatchObject({
      available: -3500,
      dailySuggested: -3500,
    })
    expect(budgetAt(ledger, '2024-03-01')).toMatchObject({
      base: 29000,
      carry: -3500,
      todayRemaining: 29000 / 31 + 500,
      refunds: 500,
      remaining: 26000,
    })
    expense.amount = 32000
    expect(budgetAt(ledger, '2024-03-01').carry).toBe(-5500)
    expense.deleted = true
    expect(budgetAt(ledger, '2024-03-01').carry).toBe(26500)
    ledger.entries.push(entry('late', '2024-02-01', 500))
    expect(budgetAt(ledger, '2024-04-01').carry).toBe(55500)
    expect(ledger.entries).toHaveLength(4)
  })
  it('previews a moved historical expense, a future receipt and repeated backfill without writing', () => {
    const ledger = book('2024-01')
    const old = entry('original', '2024-01-02', 10000)
    ledger.entries.push(old)
    const day = '2024-04-01'
    const changed = { ...old, amount: 20000, date: day }
    expect(previewBudget(ledger, changed, day)).toEqual(
      budgetAt({ ...ledger, entries: [changed] }, day),
    )
    expect(previewBudget(ledger, entry('future', '2024-04-02', 5000, 'income'), day)).toEqual(
      budgetAt(ledger, day),
    )
    const rule: Rule = { ...plan('rent', '2024-02', 1000, 1), type: 'expense', planned: false }
    const first = {
      ...entry(periodId('rent', '2024-02'), '2024-02-01', 1000),
      ruleId: 'rent',
      period: '2024-02',
    }
    const saved = { ...ledger, entries: [old, first], rules: [rule] }
    saved.entries.push(...dueEntries(saved, day))
    expect(previewBudget(ledger, first, day, rule)).toEqual(budgetAt(saved, day))
    expect(saved.entries).toHaveLength(4)
    expect(ledger.entries).toEqual([old])
    expect(ledger.rules).toEqual([])
  })
})

describe('累计消费盈余', () => {
  it('tracks days without spending, savings, break-even and overspending through the cutoff', () => {
    const ledger = book('2024-04')
    ledger.rules.push(plan('baseline', '2024-04', 3000, 1))
    ledger.entries.push(
      entry('first', '2024-04-02', 100),
      entry('second', '2024-04-02', 50),
      entry('third', '2024-04-03', 150),
      entry('fourth', '2024-04-04', 180),
      entry('future', '2024-04-05', 5000),
      { ...entry('deleted', '2024-04-01', 700), deleted: true },
    )
    expect(trendFor(ledger, '2024-04-04')).toEqual([
      { day: 1, spent: 0, reference: 100, surplus: 100 },
      { day: 2, spent: 150, reference: 200, surplus: 50 },
      { day: 3, spent: 300, reference: 300, surplus: 0 },
      { day: 4, spent: 480, reference: 400, surplus: -80 },
    ])
  })

  it('isolates spending from carry, booked planned income, extra income and refunds', () => {
    const ledger = book('2024-03')
    ledger.rules.push(plan('baseline', '2024-04', 3000, 1))
    ledger.entries.push(entry('spent', '2024-04-02', 160))
    const date = '2024-04-02'
    const expected = trendFor(ledger, date)
    ledger.configs[0].openingBalance = 9000
    ledger.entries.push(
      entry('previous', '2024-03-31', 1000),
      ...dueEntries(ledger, date),
      entry('extra', date, 800000000, 'income'),
      entry('refund', date, 90000000, 'refund'),
    )
    expect(trendFor(ledger, date)).toEqual(expected)
    expect(expected.at(-1)).toEqual({ day: 2, spent: 160, reference: 200, surplus: 40 })
    expect(budgetAt(ledger, date)).toMatchObject({
      spent: 160,
      carry: 8000,
      extraIncome: 800000000,
      refunds: 90000000,
      dailyBase: 100,
      todayRemaining: 889999940,
      available: 890008040,
      remaining: 890010840,
      dailySuggested: 890010840 / 29,
    })
  })

  it.each([
    ['2023-02', 28],
    ['2024-02', 29],
    ['2024-04', 30],
    ['2024-05', 31],
  ] as const)(
    'uses every natural day and the unrounded, adjusted reference in %s',
    (month, days) => {
      const ledger = book(month)
      ledger.rules.push(plan('baseline', month, 10000, 1))
      ledger.adjustments.push({ ...entity(month, stamp), month, amount: 1 })
      const last = occurrenceDate(month, 'last')
      ledger.entries.push(entry('month-end', last, 10000))
      const rows = trendFor(ledger, last)
      expect(rows).toHaveLength(days)
      expect(rows[1].reference).toBeCloseTo((10001 * 2) / days, 10)
      expect(rows.at(-1)).toEqual({ day: days, spent: 10000, reference: 10001, surplus: 1 })
    },
  )

  it('preserves cent differences even at the month end of a large budget', () => {
    const ledger = book('2024-04')
    const base = Number.MAX_SAFE_INTEGER - 7
    ledger.rules.push(plan('baseline', '2024-04', base, 1))
    ledger.entries.push(entry('spent', '2024-04-30', base - 1))
    expect(trendFor(ledger, '2024-04-30').at(-1)).toEqual({
      day: 30,
      spent: base - 1,
      reference: base,
      surplus: 1,
    })
  })
})

describe('每月期次', () => {
  it('deletes a series from the chosen month, including later revisions received in a merge', () => {
    const ledger = book('2024-01')
    ledger.rules.push(plan('salary', '2024-01', 1000, 1), plan('salary', '2024-05', 2000, 1))
    ledger.entries.push(...dueEntries(ledger, '2024-03-15'))
    const result = deleteRuleFromMonth(ledger, 'salary', '2024-03')
    result.rules.push(plan('salary', '2024-06', 3000, 1)) // previously unseen offline revision
    expect(monthBase(result, '2024-02')).toBe(1000)
    expect(monthBase(result, '2024-03')).toBe(0)
    expect(monthBase(result, '2024-06')).toBe(0)
    expect(result.entries).toEqual(ledger.entries)
    expect(dueEntries(result, '2024-07-01')).toEqual([])
    expect(deleteRuleFromMonth(result, 'salary', '2024-03')).toBe(result)
  })
  it('backfills missed dates with the original anchor, including leap February', () => {
    const ledger = book('2024-01')
    ledger.rules.push({ ...plan('rent', '2023-01', 10000, 31), planned: false, type: 'expense' })
    const devices = [
      dueEntries(ledger, '2024-04-29'),
      dueEntries(structuredClone(ledger), '2024-04-29'),
    ]
    expect(devices[0].map((e) => e.date)).toEqual(['2024-01-31', '2024-02-29', '2024-03-31'])
    expect(devices[0]).toEqual(devices[1])
    expect(occurrenceDate('2023-02', 31)).toBe('2023-02-28')
    expect(occurrenceDate('2024-02', 'last')).toBe('2024-02-29')
    ledger.entries.push(...devices[0])
    expect(dueEntries(ledger, '2024-04-29')).toEqual([])
    expect(dueEntries(ledger, '2024-04-30').map((e) => e.date)).toEqual(['2024-04-30'])
    expect(budgetAt(ledger, '2024-04-29').spent).toBe(0)
  })
  it('keeps the first entry, tombstones and past revisions across edits and disabling', () => {
    const ledger = book('2024-01')
    const initial = plan('side', '2024-01', 1000, 15)
    ledger.rules.push(initial)
    const first = {
      ...entry(periodId('side', '2024-01'), '2024-01-17', 1000, 'income'),
      ruleId: 'side',
      period: '2024-01',
      planned: true,
    }
    ledger.entries.push(first)
    expect(dueEntries(ledger, '2024-01-31')).toEqual([])
    const [feb] = dueEntries(ledger, '2024-02-29')
    ledger.entries.push({ ...feb, deleted: true })
    ledger.rules.push(plan('side', '2024-03', 1555, 10), {
      ...plan('side', '2024-04', 1555, 10),
      enabled: false,
    })
    const generated = dueEntries(ledger, '2024-09-30')
    expect(generated).toHaveLength(1)
    expect(generated[0]).toMatchObject({ date: '2024-03-10', amount: 1555 })
    expect(ledger.entries[0]).toEqual(first)
    expect(monthBase(ledger, '2024-02')).toBe(1000)
    expect(monthBase(ledger, '2024-03')).toBe(1555)
    expect(monthBase(ledger, '2024-04')).toBe(0)
  })
})
