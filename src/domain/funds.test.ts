import { describe, expect, it } from 'vitest'
import { emptyLedger, entity, type Entry, type Ledger } from './model'
import { budgetAt, planStates, previewBudget, trendFor, wishStates } from './budget'
import { increaseSaving, saveAllocation, savingStep, savingsAt, transferFunds } from './funds'
import { checkPayment, detachPayment, saveTarget } from './targets'

const first = '2026-12-01'
const yesterday = '2026-12-11'
const today = '2026-12-12'
const tomorrow = '2026-12-13'
const last = '2026-12-31'
const next = '2027-01-01'
const a = 'wish:a'
const b = 'wish:b'
const planId = 'plan:rent'

function target(id: string, amount: number, date = first) {
  return { ...entity(id), amount, date, name: id, tagIds: [] }
}

function flow(id: string, amount: number, date = today, type: Entry['type'] = 'expense'): Entry {
  return { ...entity(id), amount, date, type, note: '', tagIds: [] }
}

function payment(paymentFor: string, amount: number, date = today): Entry {
  return { ...flow('payment:' + paymentFor, amount, date), paymentFor }
}

function book(base = 248000, openingBalance = 0): Ledger {
  return {
    ...emptyLedger(),
    configs: [{ ...entity('budget'), startMonth: '2026-12', openingBalance }],
    adjustments: [{ ...entity('2026-12'), month: '2026-12', amount: base }],
    wishes: [target(a, 200000), target(b, 200000)],
  }
}

describe('预算支出', () => {
  it('编辑、取消、支付与解除关联都校验当前项目和月份', () => {
    const created = saveTarget(book(), target(planId, 15000, today), today)
    const initial = created.plans[0]
    const edited = saveTarget(created, { ...initial, amount: 17000 }, today, initial)
    const plan = edited.plans[0]
    expect(budgetAt(edited, today).reserved).toBe(17000)
    expect(() => saveTarget(edited, initial, today, initial)).toThrow()
    const closed = saveTarget(edited, { ...plan, closedOn: tomorrow }, tomorrow, plan)
    expect(budgetAt(closed, today).reserved).toBe(17000)
    expect(budgetAt(closed, tomorrow).reserved).toBe(0)
    const entry = payment(planId, 16000, tomorrow)
    expect(() => checkPayment(closed, plan, entry, tomorrow)).toThrow()
    checkPayment(edited, plan, entry, today)
    expect(() => checkPayment(edited, plan, { ...entry, date: next }, next)).toThrow()
    checkPayment(edited, plan, entry, tomorrow)
    const paid = { ...edited, entries: [entry] }
    expect(() => saveTarget(paid, { ...plan, closedOn: tomorrow }, tomorrow, plan)).toThrow()
    const detached = detachPayment(paid, plan, entry, next)
    expect(detached.entries[0].paymentFor).toBeUndefined()
    expect(budgetAt(detached, today).reserved).toBe(17000)
    expect(budgetAt(detached, tomorrow)).toMatchObject({ reserved: 0, netSpent: 16000 })
    expect(budgetAt(detached, next).remaining).toBe(budgetAt(paid, next).remaining)
  })

  it('已付项目可改名、调整预计和重复设置，实际流水独立保留', () => {
    const ledger = book()
    const plan = target(planId, 15000, today)
    ledger.plans.push(plan)
    ledger.entries.push({ ...payment(planId, 13800), note: '账单备注' })
    const before = budgetAt(ledger, today)
    const updated = saveTarget(ledger, {
      ...plan, name: '宽带', monthly: true, amount: 16000, tagIds: ['home'],
    }, today, plan)
    expect(updated.entries).toBe(ledger.entries)
    expect(updated.entries[0]).toMatchObject({ note: '账单备注', amount: 13800, tagIds: [] })
    expect(budgetAt(updated, today)).toEqual(before)
    expect(planStates(updated, next)[0].plan).toMatchObject({ name: '宽带', amount: 16000 })
    expect(() => saveTarget(updated, plan, today, plan)).toThrow('项目已变更')
    const paid = updated.plans[0]
    expect(() => saveTarget(updated, { ...paid, monthly: false }, next, paid)).toThrow('历史月份')
    expect(() => saveTarget(updated, { ...paid, closedOn: today }, today, paid)).toThrow('已经付款')
    updated.entries.push(payment(a, 3000))
    const wish = updated.wishes[0]
    expect(() => saveTarget(updated, { ...wish, name: '新名称' }, today, wish)).toThrow('已经付款')
  })

  it('补记早于创建日的付款，历史基准、退款、解除和删除均按实际日期计算', () => {
    const plan = target(planId, 15000, today)
    const ledger = saveTarget(book(250000), plan, today)
    const row = ledger.plans[0]
    const paid = payment(plan.id, 13800, yesterday)
    checkPayment(ledger, row, paid, today)
    const saved = { ...ledger, entries: [paid] }
    expect(budgetAt(saved, '2026-12-10').base).toBe(250000)
    expect(budgetAt(saved, yesterday)).toMatchObject({
      base: 236200, remaining: 236200, dailyNetSpent: 0, reserved: 0,
    })
    expect(savingsAt(saved, today).surplus).toBe(Math.floor(236200 / 31))
    expect(trendFor(saved, yesterday).at(-1)?.netSpent).toBe(0)
    expect(previewBudget(ledger, paid, today)).toEqual(budgetAt(saved, today))
    const detached = detachPayment(saved, row, paid, today)
    expect(planStates(detached, today)).toHaveLength(0)
    expect(detached.plans[0].closedOn).toBe(today)
    expect(budgetAt(detached, yesterday).dailyNetSpent).toBe(13800)
    saved.entries.push(flow('refund', 1800, yesterday, 'refund'))
    expect(budgetAt(saved, yesterday).remaining).toBe(238000)
    paid.deleted = true
    expect(budgetAt(saved, yesterday).reserved).toBe(0)
    expect(budgetAt(saved, today).reserved).toBe(15000)
  })

  it('未来付款在到期前按预计数预留，到期后按实付结算', () => {
    const ledger = saveTarget(book(250000), target(planId, 15000, today), today)
    const entry = payment(planId, 13800, last)
    expect(previewBudget(ledger, entry, today)).toEqual(budgetAt(ledger, today))
    ledger.entries.push(entry)
    expect(budgetAt(ledger, today)).toMatchObject({ remaining: 235000, reserved: 15000 })
    expect(budgetAt(ledger, last)).toMatchObject({ remaining: 236200, reserved: 0 })
    expect(budgetAt(ledger, next).carry).toBe(236200)
  })

  it('每月独立预留，跳月、调价、停用和取消均保留前期', () => {
    const once = saveTarget(book(), target(planId, 15000, today), today)
    expect(planStates(once, next)).toHaveLength(0)
    const repeating = saveTarget(once, { ...once.plans[0], monthly: true }, today, once.plans[0])
    const january = planStates(repeating, next)[0].plan
    expect(january).toMatchObject({ date: next, seriesId: planId, monthly: true })
    expect(budgetAt(repeating, next)).toMatchObject({ carry: 248000, reserved: 15000 })
    expect(budgetAt(repeating, '2028-02-29').remaining).toBe(233000)
    expect(repeating.entries).toHaveLength(0)
    const edited = saveTarget(repeating, { ...january, amount: 16000 }, next, january)
    const feb = '2027-02-01'
    expect(budgetAt(edited, last).reserved).toBe(15000)
    expect(budgetAt(edited, feb).reserved).toBe(16000)
    const current = planStates(edited, next)[0].plan
    const stopped = saveTarget(edited, { ...current, monthly: false }, next, current)
    expect(budgetAt(stopped, next).reserved).toBe(16000)
    expect(budgetAt(stopped, feb).reserved).toBe(0)
    const cancelled = saveTarget(repeating, { ...january, closedOn: next }, next, january)
    expect(planStates(cancelled, next)).toHaveLength(0)
    expect(planStates(cancelled, feb)).toHaveLength(0)
    expect(budgetAt(cancelled, last).reserved).toBe(15000)
    expect(() => saveTarget(cancelled, { ...january, monthly: false }, next, january)).toThrow()
  })

  it.each([13800, 16000])('预计 150 元，实付 %i 分只改变差额', (amount) => {
    const ledger = book(250000)
    ledger.plans.push(target(planId, 15000, yesterday))
    expect(budgetAt(ledger, '2026-12-10').remaining).toBe(250000)
    expect(budgetAt(ledger, today)).toMatchObject({
      base: 235000, dailyBase: 235000 / 31, remaining: 235000, reserved: 15000, spent: 0,
    })
    const paid = payment(planId, amount)
    const simulated = previewBudget(ledger, paid, today)
    expect(ledger.entries).toHaveLength(0)
    ledger.entries.push(paid)
    const base = 250000 - amount
    expect(budgetAt(ledger, today)).toEqual(simulated)
    expect(previewBudget(ledger, paid, today)).toEqual(simulated)
    expect(simulated).toMatchObject({
      regularBase: 250000, base, dailyBase: base / 31, remaining: base,
      todayRemaining: base / 31, reserved: 0, spent: amount, netSpent: amount,
    })
    expect(budgetAt(ledger, yesterday).reserved).toBe(15000)
    expect(trendFor(ledger, today)[0].reference).toBeCloseTo(base / 31)
    expect(trendFor(ledger, today).at(-1)?.netSpent).toBe(0)
    expect(budgetAt(ledger, next).carry).toBe(base)

    paid.amount = 12400
    ledger.entries.push(flow('refund', 2400, today, 'refund'))
    expect(budgetAt(ledger, today)).toMatchObject({ base: 237600, remaining: 240000 })
    expect(trendFor(ledger, today).at(-1)?.netSpent).toBe(-2400)
    paid.deleted = true
    expect(budgetAt(ledger, today)).toMatchObject({ reserved: 15000, remaining: 237400 })
    expect(planStates(ledger, today)[0].payment).toBeUndefined()
  })

  it('取消和到期只释放未付预留，取消与实付冲突时优先保留实付', () => {
    const ledger = book(250000)
    ledger.plans.push(target(planId, 15000, today))
    expect(budgetAt(ledger, last).remaining).toBe(235000)
    expect(budgetAt(ledger, next)).toMatchObject({ remaining: 250000, reserved: 0 })
    ledger.plans[0].closedOn = tomorrow
    expect(budgetAt(ledger, today).reserved).toBe(15000)
    expect(budgetAt(ledger, tomorrow).remaining).toBe(250000)
    const paid = payment(planId, 13800)
    ledger.entries.push(paid)
    expect(budgetAt(ledger, tomorrow)).toMatchObject({ base: 236200, remaining: 236200 })
    delete paid.paymentFor
    ledger.plans[0].closedOn = paid.date
    expect(budgetAt(ledger, tomorrow)).toMatchObject({ base: 250000, remaining: 236200 })
    expect(trendFor(ledger, tomorrow).at(-1)?.netSpent).toBe(13800)
  })
})

describe('愿望购买与专项守恒', () => {
  it('降低目标前保留超出的已攒金额，取消时按日期释放，重试同一划转仍只扣一次', () => {
    const current = transferFunds(book(), a, 3000, today, today, 'single')
    const wish = current.wishes[0]
    expect(transferFunds(current, a, 3000, today, today, 'single')).toBe(current)
    expect(() => saveTarget(current, { ...wish, amount: 2999 }, today, wish)).toThrow('划回')
    expect(() => transferFunds(current, a, 100, today, tomorrow, 'late')).toThrow()
    const closed = saveTarget(current, { ...wish, closedOn: tomorrow }, tomorrow, wish)
    expect(budgetAt(closed, today).earmarked).toBe(3000)
    expect(budgetAt(closed, tomorrow).earmarked).toBe(0)
    expect(closed.transfers).toEqual(current.transfers)
  })

  it.each([9000, 10000, 13000])('跨年支付 %i 分，冻结、实付、退款可逆且不重复', (amount) => {
    const ledger = transferFunds(book(), a, 10000, today, today, 'add')
    expect(budgetAt(ledger, yesterday).earmarked).toBe(0)
    expect(budgetAt(ledger, today)).toMatchObject({
      remaining: 238000, earmarked: 10000, todayRemaining: 8000, spent: 0,
    })
    expect(trendFor(ledger, today)).toEqual(trendFor(book(), today))
    expect(budgetAt(ledger, next)).toMatchObject({
      remaining: 238000, carry: 248000, earmarked: 10000,
    })
    const purchase = payment(a, amount, next)
    const preview = previewBudget(ledger, purchase, next)
    ledger.entries.push(purchase)
    expect(budgetAt(ledger, next)).toEqual(preview)
    expect(budgetAt(ledger, last).remaining).toBe(238000)
    expect(preview).toMatchObject({ remaining: 248000 - amount, earmarked: 0, netSpent: amount })
    expect(trendFor(ledger, next)[0].surplus).toBe(-amount)
    expect(wishStates(ledger, next)[0]).toMatchObject({ saved: 0, payment: purchase })
    purchase.amount += 100
    ledger.entries.push(flow('refund', 100, next, 'refund'))
    expect(budgetAt(ledger, next).remaining).toBe(248000 - amount)
    purchase.deleted = true
    expect(budgetAt(ledger, next)).toMatchObject({ remaining: 238100, earmarked: 10000 })
    expect(budgetAt(ledger, '2027-02-01').remaining).toBe(238100)
  })

  it('部分划回、取消及查询旧日期保留其他项目资金，重复操作不会新增', () => {
    const initial = book()
    const firstMove = transferFunds(initial, a, 12345, today, today, 'first')
    const other = transferFunds(firstMove, b, 5000, today, today, 'second')
    const ledger = transferFunds(other, a, -12000, today, today, 'third')
    expect(transferFunds(ledger, a, -12000, today, today, 'third')).toBe(ledger)
    expect(initial.transfers).toHaveLength(0)
    expect(ledger.entries).toHaveLength(0)
    expect(budgetAt(ledger, today)).toMatchObject({ remaining: 242655, earmarked: 5345 })
    expect(() => transferFunds(ledger, a, -346, today, today, 'bad')).toThrow()
    ledger.wishes[0].closedOn = tomorrow
    expect(() => transferFunds(ledger, a, 1, tomorrow, tomorrow, 'closed')).toThrow()
    expect(budgetAt(ledger, tomorrow).earmarked).toBe(5000)
    expect(budgetAt(ledger, today).earmarked).toBe(5345)
  })

  it('并发划回超过原余额时不产生资金，后续存入仍全额保留', () => {
    const ledger = transferFunds(book(), a, 5000, yesterday, yesterday, '1')
    ledger.transfers.push(
      { ...entity('2'), date: today, wishId: a, amount: -5000 },
      { ...entity('3'), date: today, wishId: a, amount: -5000 },
      { ...entity('4'), date: tomorrow, wishId: a, amount: 2000 },
    )
    ledger.transfers.reverse()
    expect(budgetAt(ledger, today).remaining).toBe(248000)
    expect(wishStates(ledger, tomorrow)[0]).toMatchObject({ saved: 2000, conflict: true })
  })
})

describe('共享划转上限', () => {
  it('剩余 3000、基准 80、含今日 20 天，普通和攒钱分别最多 1360 和 40', () => {
    const ledger = book(248000, 56000)
    ledger.entries.push(flow('dinner', 4000, yesterday))
    expect(savingsAt(ledger, today)).toMatchObject({
      totalCap: 140000, savingCap: 4000, ordinaryCap: 136000, surplus: 4000,
    })
    const saved = saveAllocation(ledger, { [a]: 2000 }, today, today)
    expect(savingsAt(saved, today)).toMatchObject({
      totalCap: 138000, savingCap: 2000, ordinaryCap: 136000, fullCap: 4000,
    })
    const moved = transferFunds(saved, b, 136000, today, today, 'max')
    expect(() => transferFunds(moved, a, 1, today, today, 'over')).toThrow()
    expect(savingsAt(moved, today)).toMatchObject({ ordinaryCap: 0, savingCap: 2000 })
    const final = saveAllocation(moved, { [a]: 4000 }, today, today)
    expect(budgetAt(final, today)).toMatchObject({ dailySuggested: 8000, dailyBase: 8000 })
    expect(savingsAt(final, today)).toMatchObject({ totalCap: 0, fullCap: 4000 })
  })

  it('初日与末日均保护完整基准，分摊保留精度，负基准不制造划转余额', () => {
    const ledger = book(10001, 20)
    expect(savingsAt(ledger, first)).toMatchObject({ ordinaryCap: 20, surplus: 0 })
    expect(savingsAt(ledger, last).totalCap).toBe(10021 - 323)
    ledger.plans.push(target(planId, 10010))
    expect(budgetAt(ledger, today)).toMatchObject({ base: -9, remaining: 11 })
    expect(savingsAt(ledger, today).totalCap).toBe(11)
    ledger.entries.push(flow('over', 20))
    expect(savingsAt(ledger, today).totalCap).toBe(0)
    expect(budgetAt(ledger, today).dailySuggested).toBeLessThan(0)
  })

  it('保护额按当天完整基准，平账或已消费不能降低保护额', () => {
    const ledger = book()
    ledger.balances.push({ ...entity('offset'), note: '', amount: 2000, start: today, end: today, weekdays: false })
    ledger.entries.push(flow('large', 87000))
    expect(savingsAt(ledger, today)).toMatchObject({
      totalCap: 1000, savingCap: 1000, ordinaryCap: 0, fullCap: 1000,
    })
    expect(() => saveAllocation(ledger, { [b]: 1001 }, today, today)).toThrow()
    expect(() => transferFunds(ledger, a, 1, today, today, 'extra')).toThrow()
  })

  it('历史修改导致专项超额时拒绝新增，允许减少，重新核实最新余额', () => {
    const ledger = transferFunds(book(), a, 80000, today, today, 'ok')
    ledger.entries.push(flow('late', 20000, yesterday))
    expect(savingsAt(ledger, today)).toMatchObject({ overLimit: true, ordinaryCap: 0 })
    expect(() => transferFunds(ledger, b, 1, today, today, 'over')).toThrow()
    const repaired = transferFunds(ledger, a, -12000, today, today, 'undo')
    expect(savingsAt(repaired, today)).toMatchObject({ overLimit: false, totalCap: 0 })
    expect(budgetAt(repaired, today).earmarked).toBe(68000)
  })
})

describe('昨日盈余与每日整份覆盖', () => {
  it('昨日扣平账、扣日常净支出，跨年计入退款，排除计划支付与额外收入', () => {
    const ledger = book(258000)
    ledger.plans.push(target(planId, 15000))
    ledger.entries.push(
      payment(planId, 10000, last),
      flow('gift', 1000000, last, 'income'),
      flow('refund', 5000, last, 'refund'),
      flow('lunch', 2000, last),
    )
    ledger.balances.push({ ...entity('offset'), note: '', amount: 2000, start: last, end: last, weekdays: false })
    expect(savingsAt(ledger, next).surplus).toBe(9000)
    expect(savingsAt(ledger, '2027-01-02')).toMatchObject({ surplus: 0, savingCap: 0 })
    ledger.entries.push(flow('late', 9001, last))
    expect(savingsAt(ledger, next).surplus).toBe(0)
  })

  it('首次 30/10，改为 20/20，重复保存、清零及过期时保留单日唯一记录', () => {
    const ledger = book(155000)
    const saved = saveAllocation(ledger, { [a]: 3000, [b]: 1000 }, today, today)
    expect(ledger.allocations).toHaveLength(0)
    expect(savingsAt(saved, today)).toMatchObject({
      allocated: 4000, fullCap: 5000, amounts: { [a]: 3000, [b]: 1000 }, savingCap: 1000,
    })
    const edited = saveAllocation(saved, { [a]: 2000, [b]: 2000 }, today, today)
    expect(saveAllocation(edited, { [b]: 2000, [a]: 2000 }, today, today)).toBe(edited)
    expect(edited.allocations).toHaveLength(1)
    expect(edited.allocations[0].id).toBe('allocation:' + today)
    expect(budgetAt(edited, today).earmarked).toBe(4000)
    expect(budgetAt(edited, yesterday).earmarked).toBe(0)
    expect(() => saveAllocation(edited, {}, today, tomorrow)).toThrow()
    expect(() => transferFunds(edited, a, -1, today, today, 'early')).toThrow()
    const released = transferFunds(edited, a, -1500, tomorrow, tomorrow, 'later')
    expect(budgetAt(released, tomorrow).earmarked).toBe(2500)
    expect(budgetAt(released, today).earmarked).toBe(4000)
    const clear = saveAllocation(edited, {}, today, today)
    expect(clear.allocations).toHaveLength(1)
    expect(clear.allocations[0].amounts).toEqual({})
    expect(budgetAt(clear, today)).toEqual(budgetAt(ledger, today))
  })

  it('目标缺口只扣此前专项，旧方案超限可减少，结算后的分配锁定', () => {
    const ledger = transferFunds(book(), a, 3000, today, today, 'ordinary')
    ledger.wishes[0].amount = 5000
    expect(() => saveAllocation(ledger, { [a]: 2001 }, today, today)).toThrow()
    expect(() => transferFunds(ledger, a, 2001, today, today, 'over')).toThrow()
    const saved = saveAllocation(ledger, { [a]: 2000, [b]: 1000 }, today, today)
    expect(savingsAt(saved, today).wishes[0]).toMatchObject({ saved: 5000, gap: 0, releasable: 3000 })
    saved.entries.push(payment(a, 3500))
    expect(savingsAt(saved, today)).toMatchObject({ locked: 2000, allocated: 3000 })
    expect(() => saveAllocation(saved, {}, today, today)).toThrow()
    saved.entries.push(flow('late', 5500, yesterday))
    expect(savingsAt(saved, today).overLimit).toBe(true)
    expect(() => saveAllocation(saved, { [a]: 2000, [b]: 1001 }, today, today)).toThrow()
    const reduced = saveAllocation(saved, { [a]: 2000, [b]: 900 }, today, today)
    expect(savingsAt(reduced, today).allocated).toBe(2900)
    const repaired = saveAllocation(reduced, { [a]: 2000 }, today, today)
    expect(savingsAt(repaired, today)).toMatchObject({ overLimit: false, allocated: 2000 })
    expect(budgetAt(repaired, today).earmarked).toBe(0)
  })

  it('步长按进入时上限取值，最后一步不超出剩余或目标缺口', () => {
    expect([0, 1000, 1001, 5000, 5001, 10000, 10001, 20000, 20001].map(savingStep))
      .toEqual([100, 100, 500, 500, 1000, 1000, 2000, 2000, 5000])
    expect(increaseSaving(500, 500, 123, 400)).toBe(623)
    expect(increaseSaving(500, 500, 250, 1)).toBe(501)
    expect(increaseSaving(500, 500, -25, 400)).toBe(500)
  })
})
