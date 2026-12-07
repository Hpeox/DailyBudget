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
    ledger.rules.push(plan('budget', month, 10001, 1))
    ledger.entries.push(...dueEntries(ledger, month + '-01'))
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
  it('uses only released regular income alongside current spending and extra income', () => {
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
    ).toEqual(['66.67', '16.67', '16.67', '1,350.00', '64.29'])
    ledger.entries.push(entry('extra', day, 10000, 'income'))
    const after = budgetAt(ledger, day)
    expect(
      [after.dailyBase, after.available, after.remaining, after.dailySuggested].map(formatMoney),
    ).toEqual(['66.67', '116.67', '1,450.00', '69.05'])
    ledger.entries.push(...dueEntries(ledger, '2024-04-30'))
    expect(budgetAt(ledger, '2024-04-30')).toMatchObject({
      actualIncome: 260000,
      extraIncome: 10000,
      remaining: 165000,
      spent: 95000,
    })
  })
  it('rebuilds the entire accrued reference when a regular payment is released', () => {
    const ledger = book('2024-01')
    ledger.rules.push(plan('first', '2024-01', 200000, 1), plan('last', '2024-01', 50000, 'last'))
    expect(budgetAt(ledger, '2024-01-31').base).toBe(0) // Due rules alone never fund the budget.
    ledger.entries.push(...dueEntries(ledger, '2024-01-01'))
    const before = budgetAt(ledger, '2024-01-30')
    expect(before).toMatchObject({
      base: 200000,
      dailyBase: 200000 / 31,
      todayRemaining: 200000 / 31,
      remaining: 200000,
      dailySuggested: 100000,
      extraIncome: 0,
    })
    expect(formatMoney(before.available)).toBe('1,935.48')
    const referenceBefore = trendFor(ledger, '2024-01-30')
    ledger.entries.push(...dueEntries(ledger, '2024-01-31'))
    expect(budgetAt(ledger, '2024-01-30')).toEqual(before)
    expect(trendFor(ledger, '2024-01-30')).toEqual(referenceBefore)
    expect(formatMoney(referenceBefore[0].reference)).toBe('64.52')
    const rows = trendFor(ledger, '2024-01-31')
    expect(rows).toHaveLength(31)
    rows.forEach(({ day, reference, surplus }) => {
      expect(reference).toBeCloseTo((250000 * day) / 31, 8)
      expect(surplus).toBe(reference)
    })
    expect(formatMoney(budgetAt(ledger, '2024-01-31').dailyBase)).toBe('80.65')
    expect(budgetAt(ledger, '2024-01-31')).toMatchObject({
      base: 250000,
      todayRemaining: 250000 / 31,
      available: 250000,
      remaining: 250000,
    })
    expect(budgetAt(ledger, '2024-02-01')).toMatchObject({ carry: 250000, base: 0 })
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
    expect(budgetAt(ledger, '2024-04-30')).toMatchObject({ available: 60000, actualIncome: 65000 })
    ledger.entries.push(...dueEntries(ledger, '2024-06-15'))
    expect(monthBase(ledger, '2024-05', '2024-06-15')).toBe(70000)
    expect(monthBase(ledger, '2024-06', '2024-06-14')).toBe(0)
    expect(monthBase(ledger, '2024-06', '2024-06-15')).toBe(80000)
    expect(budgetAt(ledger, '2024-06-15')).toMatchObject({
      carry: 130000,
      remaining: 210000,
      extraIncome: 0,
    })
  })
  it('carries positive and negative balances, recomputing from edited or deleted history', () => {
    const ledger = book('2024-02', -2500)
    ledger.rules.push(plan('regular', '2023-01', 29000, 15))
    const expense = entry('spent', '2024-02-10', 30000)
    ledger.entries.push(
      expense,
      entry('before', '2024-01-10', 90000),
      entry('refund', '2024-03-01', 500, 'refund'),
      ...dueEntries(ledger, '2024-03-15'),
    )
    expect(budgetAt(ledger, '2024-01-31')).toMatchObject({ base: 0, carry: 0, available: 0 })
    expect(budgetAt(ledger, '2024-02-29')).toMatchObject({
      available: -3500,
      dailySuggested: -3500,
    })
    expect(budgetAt(ledger, '2024-03-01')).toMatchObject({
      base: 0,
      carry: -3500,
      todayRemaining: 500,
      netSpent: -500,
      refunds: 500,
      remaining: -3000,
    })
    expense.amount = 32000
    expect(budgetAt(ledger, '2024-03-01').carry).toBe(-5500)
    expense.deleted = true
    expect(budgetAt(ledger, '2024-03-01').carry).toBe(26500)
    ledger.entries.push(entry('late', '2024-02-01', 500))
    expect(budgetAt(ledger, '2024-04-01').carry).toBe(55500)
    expect(ledger.entries).toHaveLength(6)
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
  it('moves an edited release to its ledger date, preserving its period ID in preview and after saving', () => {
    const ledger = book('2023-12')
    ledger.rules.push(plan('salary', '2023-12', 10000, 'last'))
    const [december] = dueEntries(ledger, '2023-12-31')
    ledger.entries.push(december)
    const moved = { ...december, date: '2024-01-15', amount: 12500 }
    const saved = { ...ledger, entries: [moved] }
    for (const [date, base] of [
      ['2023-12-31', 0],
      ['2024-01-14', 0],
      ['2024-01-15', 12500],
    ] as const) {
      expect(dueEntries(saved, date)).toEqual([])
      const after = budgetAt(saved, date)
      expect(previewBudget(ledger, moved, date)).toEqual(after)
      expect(after).toMatchObject({ base, carry: 0, remaining: base, extraIncome: 0 })
    }
    expect(ledger.entries[0].date).toBe('2023-12-31')
    // Removing an occurrence from the ledger also removes its release, without regenerating it.
    const removed = { ...moved, deleted: true }
    const afterDelete = { ...ledger, entries: [removed] }
    expect(dueEntries(afterDelete, '2024-01-15')).toEqual([])
    expect(previewBudget(saved, removed, '2024-01-15')).toEqual(budgetAt(afterDelete, '2024-01-15'))
    expect(budgetAt(afterDelete, '2024-01-15').remaining).toBe(0)
  })
})

describe('累计消费盈余', () => {
  it('counts partial and full refunds on their own dates, carrying only the closing balance across years', () => {
    const ledger = book('2023-12', 250)
    ledger.rules.push(plan('salary', '2023-12', 31000, 1))
    ledger.entries.push(...dueEntries(ledger, '2024-01-01'), entry('purchase', '2023-12-15', 9000))
    ledger.entries.push(
      entry('partial', '2023-12-16', 3000, 'refund'),
      entry('rest', '2023-12-31', 6000, 'refund'),
      entry('other-refund', '2024-01-01', 1500, 'refund'),
      { ...entry('void-refund', '2023-12-16', 200000, 'refund'), deleted: true },
    )
    expect(trendFor(ledger, '2023-12-15').at(-1)).toEqual({
      day: 15,
      netSpent: 9000,
      reference: 15000,
      surplus: 6000,
    })
    expect(trendFor(ledger, '2023-12-16').at(-1)).toEqual({
      day: 16,
      netSpent: 6000,
      reference: 16000,
      surplus: 10000,
    })
    expect(budgetAt(ledger, '2023-12-16')).toMatchObject({
      available: 10250,
      remaining: 25250,
      dailySuggested: 25250 / 16,
      todayRemaining: 4000,
    })
    expect(budgetAt(ledger, '2023-12-31')).toMatchObject({ netSpent: 0, remaining: 31250 })
    expect(budgetAt(ledger, '2024-01-01')).toMatchObject({
      carry: 31250,
      base: 31000,
      netSpent: -1500,
      available: 33750,
      remaining: 63750,
      dailySuggested: 63750 / 31,
    })
    const refund = entry('new-refund', '2024-01-01', 1000, 'refund')
    const saved = { ...ledger, entries: [...ledger.entries, refund] }
    expect(previewBudget(ledger, refund, refund.date)).toEqual(budgetAt(saved, refund.date))
    expect(trendFor(saved, refund.date)).toEqual([
      { day: 1, netSpent: -2500, reference: 1000, surplus: 3500 },
    ])
  })
  it('tracks days without spending, savings, break-even and overspending through the cutoff', () => {
    const ledger = book('2024-04')
    ledger.rules.push(plan('baseline', '2024-04', 3000, 1))
    ledger.entries.push(
      ...dueEntries(ledger, '2024-04-01'),
      entry('first', '2024-04-02', 100),
      entry('second', '2024-04-02', 50),
      entry('third', '2024-04-03', 150),
      entry('fourth', '2024-04-04', 180),
      entry('future', '2024-04-05', 5000),
      { ...entry('deleted', '2024-04-01', 700), deleted: true },
    )
    expect(trendFor(ledger, '2024-04-04')).toEqual([
      { day: 1, netSpent: 0, reference: 100, surplus: 100 },
      { day: 2, netSpent: 150, reference: 200, surplus: 50 },
      { day: 3, netSpent: 300, reference: 300, surplus: 0 },
      { day: 4, netSpent: 480, reference: 400, surplus: -80 },
    ])
  })

  it('subtracts refunds once and isolates net spending from carry and large extra income', () => {
    const ledger = book('2024-03')
    ledger.rules.push(plan('baseline', '2024-04', 3000, 1))
    const date = '2024-04-02'
    ledger.entries.push(
      ...dueEntries(ledger, date),
      entry('spent', date, 160),
      entry('refund', date, 90000000, 'refund'),
    )
    const expected = trendFor(ledger, date)
    ledger.configs[0].openingBalance = 9000
    ledger.entries.push(
      entry('previous', '2024-03-31', 1000),
      entry('extra', date, 800000000, 'income'),
    )
    expect(trendFor(ledger, date)).toEqual(expected)
    expect(expected.at(-1)).toEqual({
      day: 2,
      netSpent: -89999840,
      reference: 200,
      surplus: 90000040,
    })
    expect(budgetAt(ledger, date)).toMatchObject({
      spent: 160,
      netSpent: -89999840,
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
      ledger.entries.push(...dueEntries(ledger, last), entry('month-end', last, 10000))
      const rows = trendFor(ledger, last)
      expect(rows).toHaveLength(days)
      expect(rows[1].reference).toBeCloseTo((10001 * 2) / days, 10)
      expect(rows.at(-1)).toEqual({ day: days, netSpent: 10000, reference: 10001, surplus: 1 })
    },
  )

  it('preserves cent differences even at the month end of a large budget', () => {
    const ledger = book('2024-04')
    const base = Number.MAX_SAFE_INTEGER - 7
    ledger.rules.push(plan('baseline', '2024-04', base, 1))
    ledger.entries.push(...dueEntries(ledger, '2024-04-30'), entry('spent', '2024-04-30', base - 1))
    expect(trendFor(ledger, '2024-04-30').at(-1)).toEqual({
      day: 30,
      netSpent: base - 1,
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
    expect(monthBase(result, '2024-02', '2024-02-29')).toBe(1000)
    expect(monthBase(result, '2024-03', '2024-03-31')).toBe(1000)
    expect(monthBase(result, '2024-06', '2024-06-30')).toBe(0)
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
    ledger.entries.push(...generated)
    expect(monthBase(ledger, '2024-02', '2024-02-29')).toBe(0)
    expect(monthBase(ledger, '2024-03', '2024-03-31')).toBe(1555)
    expect(monthBase(ledger, '2024-04', '2024-04-30')).toBe(0)
  })
})
