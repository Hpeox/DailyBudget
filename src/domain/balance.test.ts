import { describe, expect, it } from 'vitest'
import { mergeLedgers, parseLedger } from '../data/snapshot'
import {
  addDays,
  balanceDeduction,
  balanceEnd,
  balanceThrough,
  changeBalance,
  deductionAt,
  effectiveDays,
  type BalanceDraft,
} from './balance'
import { budgetAt, dailyAllowanceAt, previewBudget, trendFor } from './budget'
import { emptyLedger, entity, type Entry, type Ledger } from './model'

const today = '2026-12-12' // Saturday
const id = 'balance:week'
const week: BalanceDraft = {
  amount: 10000, note: '周末聚餐', start: '2026-12-13', end: '2026-12-18', weekdays: true,
}

function book(): Ledger {
  return {
    ...emptyLedger(),
    configs: [{ ...entity('budget'), startMonth: '2026-12', openingBalance: 1000 }],
    adjustments: [
      { ...entity('2026-12'), month: '2026-12', amount: 248000 },
      { ...entity('2027-01'), month: '2027-01', amount: 310000 },
    ],
  }
}

describe('平账日期联动', () => {
  it.each([
    ['2026-12-13', '2026-12-18', 6, 5],
    ['2026-12-31', '2027-01-04', 5, 3],
    ['2024-02-28', '2024-03-01', 3, 3],
    ['2026-12-12', '2026-12-14', 3, 1],
    ['2026-12-14', '2026-12-14', 1, 1],
    ['2026-12-12', '2026-12-13', 2, 0],
    ['2026-12-14', '2026-12-13', 0, 0],
    ['2027-02-29', '2027-03-03', 0, 0],
  ] as const)('%s 至 %s 按模式统计包含两端的天数', (start, end, all, weekdays) => {
    expect(effectiveDays(start, end, false)).toBe(all)
    expect(effectiveDays(start, end, true)).toBe(weekdays)
    if (all) expect(balanceEnd(start, all, false)).toBe(end)
    if (weekdays) expect(balanceEnd(start, weekdays, true)).toBe(end)
  })

  it('改天数保留开始日，跳过周末，拒绝非正整数或越界日期', () => {
    expect(balanceEnd(today, 6, true)).toBe('2026-12-21')
    expect(balanceEnd('2024-02-29', 2, true)).toBe('2024-03-01')
    for (const count of [0, -1, 2.5, NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
      expect(balanceEnd(today, count, true)).toBe('')
    }
    expect(addDays('1000-01-01', -1)).toBe('')
    expect(balanceEnd('9999-12-31', 2, false)).toBe('')
  })

  it('任意星期起点的日期和有效天数互为逆运算', () => {
    for (let i = 0; i < 7; i++) {
      const start = addDays('2024-02-25', i)
      for (const n of [1, 2, 5, 6, 9, 10, 31, 367, 5000]) {
        const end = balanceEnd(start, n, true)
        expect(effectiveDays(start, end, true)).toBe(n)
        expect(effectiveDays(start, addDays(end, -1), true)).toBe(n - 1)
      }
    }
  })
})

describe('平账与资金守恒', () => {
  it.each([
    [10000, [3334, 3333, 3333]],
    [2, [1, 1, 0]],
    [Number.MAX_SAFE_INTEGER, [3002399751580331, 3002399751580330, 3002399751580330]],
  ] as const)('跨年分摊 %s 分，余数只分给最前面的有效日期', (amount, expected) => {
    const plan = { ...week, start: '2026-12-31', end: '2027-01-04', amount }
    const days = [0, 1, 2, 3, 4].map((n) => addDays(plan.start, n))
    const values = days.map((date) => balanceDeduction(plan, date))
    expect(values).toEqual([expected[0], expected[1], 0, 0, expected[2]])
    expect(values.reduce((sum, value) => sum + value)).toBe(amount)
    for (let i = 0; i < days.length; i++) {
      expect(balanceThrough(plan, days[i])).toBe(values.slice(0, i + 1).reduce((x, y) => x + y))
    }
    const next = changeBalance(book(), today, id, plan)
    expect(dailyAllowanceAt(next, days[0])).toBe(8000 - expected[0])
    expect(dailyAllowanceAt(next, days[1])).toBe(10000 - expected[1])
  })

  it('多项叠加可使日额度为负，真实流水、可用额度、建议、结转和趋势均独立', () => {
    const initial = book()
    initial.entries.push({
      ...entity('dinner'), date: today, amount: 10000, type: 'expense', note: '聚餐', tagIds: [],
    })
    const first = changeBalance(initial, today, id, week)
    const second = changeBalance(first, today, 'balance:extra', { ...week, amount: 35000 })
    expect(second.entries).toBe(initial.entries)
    expect(second.adjustments).toBe(initial.adjustments)
    expect(deductionAt(second, '2026-12-13')).toBe(0)
    for (let n = 2; n <= 6; n++) {
      const date = addDays(today, n)
      const baseline = budgetAt(initial, date)
      expect(dailyAllowanceAt(first, date)).toBe(6000)
      expect(dailyAllowanceAt(second, date)).toBe(-1000)
      expect(budgetAt(second, date)).toEqual({ ...baseline, deduction: 9000, todayRemaining: -1000 })
      expect(trendFor(second, date)).toEqual(trendFor(initial, date))
    }
    expect(budgetAt(second, '2027-01-01')).toEqual(budgetAt(initial, '2027-01-01'))
    const expense: Entry = {
      ...entity('lunch'), date: '2026-12-14', amount: 1300, type: 'expense', note: '', tagIds: [],
    }
    const preview = previewBudget(second, expense, expense.date)
    expect(preview.todayRemaining).toBe(-2300)
    expect(preview).toEqual(budgetAt({ ...second, entries: [...second.entries, expense] }, expense.date))
  })

  it('禁止保存过去已结束日期、空工作日和非正或非整数分金额', () => {
    for (const fields of [
      { amount: 0 }, { amount: -100 }, { amount: 1.1 }, { start: '2026-12-11' },
      { start: '2026-12-19' }, { start: today, end: '2026-12-13' },
    ]) {
      expect(() => changeBalance(book(), today, id, { ...week, ...fields })).toThrow()
    }
  })

  it('连续调整和停止保留包含当日在内的历史扣减及原分母，拒绝陈旧修改', () => {
    const first = changeBalance(book(), today, id, { ...week, amount: 10002 })
    const revised = { ...week, start: '2026-12-16', amount: 10000 }
    const next = changeBalance(first, '2026-12-15', id, revised, first.balances[0])
    expect(next.balances).toHaveLength(1)
    expect(() => changeBalance(next, '2026-12-15', id, null, first.balances[0])).toThrow(/已变更/)
    expect(() => changeBalance(next, '2026-12-15', id, { ...week, start: '2026-12-15' }, next.balances[0])).toThrow()
    const changed = changeBalance(next, '2026-12-16', id, {
      ...week, start: '2026-12-17', amount: 7001,
    }, next.balances[0])
    const stopped = changeBalance(changed, '2026-12-17', id, null, changed.balances[0])
    expect(stopped.balances).toHaveLength(1)
    expect(stopped.balances[0].history).toHaveLength(2)
    expect([2, 3, 4, 5, 6].map((offset) => deductionAt(stopped, addDays(today, offset))))
      .toEqual([2001, 2001, 3334, 3501, 0])
    expect(() => changeBalance(stopped, '2026-12-17', id, null, stopped.balances[0])).toThrow(/已结束/)
  })

  it('开始前停止只取消未来部分，已有历史仍可查询', () => {
    const first = changeBalance(book(), today, id, week)
    const cancelled = changeBalance(first, today, id, null, first.balances[0])
    expect(cancelled.balances[0].deleted).toBe(true)
    expect(deductionAt(cancelled, '2026-12-14')).toBe(0)
    const revised = changeBalance(first, '2026-12-14', id, {
      ...week, start: '2026-12-16',
    }, first.balances[0])
    const stopped = changeBalance(revised, '2026-12-15', id, null, revised.balances[0])
    expect(deductionAt(stopped, '2026-12-14')).toBe(2000)
    expect(deductionAt(stopped, '2026-12-15')).toBe(0)
    expect(deductionAt(stopped, '2026-12-16')).toBe(0)
  })

  it('跨设备同日编辑与停止按完整计划合并，历史、未来各只有一份', () => {
    const first = changeBalance(book(), today, id, week)
    const original = first.balances[0]
    const left = changeBalance(first, '2026-12-14', id, {
      ...week, start: '2026-12-15', amount: 4000,
    }, original)
    const right = changeBalance(first, '2026-12-14', id, null, original)
    for (const winner of [left, right]) {
      const loser = winner === left ? right : left
      winner.balances[0].updatedAt = '2030-01-02T00:00:00.000Z'
      loser.balances[0].updatedAt = '2030-01-01T00:00:00.000Z'
      const merged = mergeLedgers(left, right)
      expect(merged).toEqual(mergeLedgers(right, left))
      expect(merged).toEqual(parseLedger(JSON.stringify(winner)))
      expect(deductionAt(merged, '2026-12-14')).toBe(2000)
      expect(deductionAt(merged, '2026-12-15')).toBe(winner === left ? 1000 : 0)
    }
  })
})
