import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  budgetAt,
  emptyLedger,
  entity,
  planStates,
  ruleRevisionId,
  savingsAt,
  transferFunds,
  type Entry,
  type Ledger,
} from '../domain'
import { LedgerStore } from './database'
import { checkPayment, saveTarget } from '../domain/targets'
import { fingerprint, mergeLedgers, parseLedger } from './snapshot'
import { synchronize, type Drive, type RemoteFile } from './sync'

const time = '2026-01-01T00:00:00.000Z'
const later = '2026-06-01T00:00:00.000Z'
const account = { id: 'google-id-A', email: 'test@example.invalid' }
const expense = (id: string): Entry => ({
  ...entity(id, time),
  type: 'expense',
  amount: 1350,
  note: '面包',
  date: '2026-01-10',
  tagIds: [],
})

class MemoryDrive implements Drive {
  files = new Map<string, { version: number; json: string }>()
  writes = 0
  beforeWrite?: () => Promise<void>
  beforeList?: () => void
  async list(): Promise<RemoteFile[]> {
    this.beforeList?.()
    return [...this.files].map(([id, file]) => ({ id, version: String(file.version) }))
  }
  async read(id: string) {
    return this.files.get(id)!.json
  }
  async write(id: string | null, book: Ledger) {
    await this.beforeWrite?.()
    this.writes++
    const fileId = id ?? 'a'
    const version = (this.files.get(fileId)?.version ?? 0) + 1
    this.files.set(fileId, { version, json: JSON.stringify(book) })
    return { id: fileId, version: String(version) }
  }
}
const makeStore = () => new LedgerStore('test-' + crypto.randomUUID())
const put = (db: LedgerStore, entry: Entry) =>
  db.mutate((book) => ({
    ...book,
    entries: [...book.entries.filter((e) => e.id !== entry.id), entry],
  }))

function legacyBook() {
  return {
    schemaVersion: 1,
    entries: [expense('e'), { ...expense('old'), deleted: true }],
    tags: [{ ...entity('tag', time), name: '交通', deleted: true }],
    configs: [{ ...entity('budget', time), startMonth: '2026-01', openingBalance: -100 }],
    adjustments: [{ ...entity('2026-01', time), month: '2026-01', amount: 60 }],
    rules: [{
      ...entity(ruleRevisionId('salary', '2026-01'), time),
      planned: true,
      type: 'income',
      enabled: false,
      ruleId: 'salary',
      effectiveMonth: '2026-01',
      amount: 50,
      day: 'last',
      note: '',
      tagIds: [],
    }],
  }
}

const date = '2026-01-10'
const wish = { ...entity('wish:a', time), date, name: '书', amount: 10000, tagIds: [] }
const plan = { ...wish, id: 'plan:a', name: '交通' }
const allocation = { ...entity('allocation:' + date, time), date, amounts: { [wish.id]: 3000 } }
const payment = (paymentFor: string) => ({ ...expense('payment:' + paymentFor), paymentFor })
const balance = {
  ...entity('balance:a', time),
  start: '2026-01-09', end: '2026-01-12', amount: 10000, note: '', weekdays: true,
  history: [{
    start: '2026-01-01', end: '2026-01-31', amount: 15000, note: '上期',
    weekdays: false, stopAfter: '2026-01-08',
  }],
}
function managedBook(): Ledger {
  return {
    ...emptyLedger(),
    configs: [{ ...entity('budget', time), startMonth: '2026-01', openingBalance: 50000 }],
    wishes: [wish, { ...wish, id: 'wish:b' }],
    plans: [plan],
    balances: [balance],
    transfers: [{ ...entity('t', time), date, wishId: wish.id, amount: 500 }],
    allocations: [allocation],
  }
}

describe('按用户操作执行的完整同步', () => {
  let a: LedgerStore
  let b: LedgerStore
  let drive: MemoryDrive
  beforeEach(async () => {
    a = makeStore()
    b = makeStore()
    await a.bind(account)
    await b.bind(account)
    drive = new MemoryDrive()
  })
  afterEach(async () => {
    await a.delete()
    await b.delete()
  })

  it('v1 云端完整升级一次，任一同名文件来自未来版本时停止上传', async () => {
    const legacy = legacyBook()
    drive.files.set('a', { json: JSON.stringify(legacy), version: 1 })
    await synchronize(a, drive, account.id)
    const upgraded = { ...emptyLedger(), ...legacy, schemaVersion: 2 }
    expect(await a.read()).toEqual(upgraded)
    expect(JSON.parse(await drive.read('a'))).toEqual(upgraded)
    await synchronize(a, drive, account.id)
    expect(drive.writes).toBe(1)
    const unknown = JSON.stringify({ ...upgraded, schemaVersion: 3 })
    drive.files.set('z', { json: unknown, version: 1 })
    await put(a, expense('local'))
    await expect(synchronize(a, drive, account.id)).rejects.toThrow('版本')
    expect(drive.writes).toBe(1)
    expect(await drive.read('z')).toBe(unknown)
    expect((await a.device()).dirty).toBe(true)
    expect((await a.read()).entries).toContainEqual(expense('local'))
  })

  it('本地账本版本超前时拒绝写入并保留远端', async () => {
    const future = { ...managedBook(), schemaVersion: 3 }
    await a.table('book').put(future, 'main')
    drive.files.set('a', { json: JSON.stringify(legacyBook()), version: 1 })
    await expect(synchronize(a, drive, account.id)).rejects.toThrow('版本')
    await expect(a.importJSON(JSON.stringify(emptyLedger()))).rejects.toThrow('版本')
    expect(await a.table('book').get('main')).toEqual(future)
    expect(drive.writes).toBe(0)
  })

  it('合并产生失联付款时拒绝上传，保留两端记录', async () => {
    const remote = managedBook()
    remote.plans[0] = { ...plan, updatedAt: later, deleted: true }
    const local = { ...managedBook(), entries: [payment(plan.id)] }
    await a.mutate(() => local)
    drive.files.set('a', { json: JSON.stringify(remote), version: 1 })
    await expect(synchronize(a, drive, account.id)).rejects.toThrow('关联付款')
    expect(drive.writes).toBe(0)
    expect(await a.read()).toEqual(local)
    expect((await a.device()).dirty).toBe(true)
    expect(parseLedger(await drive.read('a'))).toEqual(remote)
  })

  it('同日异端分配整份覆盖，清零传播，失败后重试不复制划转与支付', async () => {
    const initial = managedBook()
    const paymentA = payment(wish.id)
    const paymentB = { ...paymentA, amount: 3200, updatedAt: later }
    const allocationB = { ...allocation, amounts: { 'wish:b': 3000 }, updatedAt: later }
    await a.mutate(() => ({ ...initial, entries: [paymentA] }))
    await b.mutate(() => ({ ...initial, entries: [paymentB], allocations: [allocationB] }))
    await synchronize(a, drive, account.id)
    drive.beforeWrite = async () => { throw Error('offline') }
    await expect(synchronize(b, drive, account.id)).rejects.toThrow('offline')
    expect((await b.read()).entries).toEqual([paymentB])
    drive.beforeWrite = undefined
    await synchronize(b, drive, account.id)
    await synchronize(a, drive, account.id)
    const merged = await a.read()
    expect(merged.allocations).toEqual([allocationB])
    expect(merged.entries).toEqual([paymentB])
    expect(merged.transfers).toEqual(initial.transfers)
    expect(merged.balances).toEqual(initial.balances)
    expect(budgetAt(merged, date).remaining).toBe(50000 - 10000 - 3200 - 3000)
    const cleared = { ...allocation, amounts: {}, updatedAt: '2026-07-01T00:00:00.000Z' }
    await a.mutate((book) => ({ ...book, allocations: [cleared] }))
    await synchronize(a, drive, account.id)
    await synchronize(b, drive, account.id)
    expect((await b.read()).allocations).toEqual([cleared])
    expect(budgetAt(await b.read(), date).remaining).toBe(50000 - 10000 - 3200)
  })

  it('A 新建文件、B 恢复并修改、A 再同步；同金额不同 ID 均保留，重复同步不重传', async () => {
    await put(a, expense('1'))
    await synchronize(a, drive, account.id)
    await synchronize(b, drive, account.id)
    expect((await b.read()).entries).toEqual([expense('1')])
    await put(b, { ...expense('1'), amount: 2300, updatedAt: later })
    await put(b, expense('2'))
    await put(a, expense('3'))
    await synchronize(b, drive, account.id)
    await synchronize(a, drive, account.id)
    const entries = (await a.read()).entries
    expect(entries.map((e) => e.amount)).toEqual([2300, 1350, 1350])
    expect(drive.writes).toBe(3)
    await synchronize(a, drive, account.id)
    expect(drive.writes).toBe(3)
    expect(await a.device()).toMatchObject({ dirty: false, lastSync: expect.any(String) })
  })

  it('删除标记随账本恢复，时间戳相同优先删除，切换账号前必须断开', async () => {
    await put(a, expense('e'))
    await synchronize(a, drive, account.id)
    await put(b, { ...expense('e'), deleted: true })
    await synchronize(b, drive, account.id)
    await synchronize(a, drive, account.id)
    expect((await a.read()).entries[0].deleted).toBe(true)
    await expect(a.bind({ id: 'other', email: 'other' })).rejects.toThrow('不同')
    await expect(synchronize(a, drive, 'other')).rejects.toThrow('账号')
    await a.bind(null)
    expect((await a.read()).entries).toHaveLength(1)
    expect((await a.device()).account).toBe(null)
  })

  it('上传期间新建及编辑保存在本地，并在下一次同步发送', async () => {
    await put(a, expense('first'))
    drive.beforeWrite = async () => {
      await put(a, expense('concurrent'))
      await put(a, { ...expense('first'), amount: 2500, updatedAt: later })
    }
    await synchronize(a, drive, account.id)
    expect((await a.read()).entries.map((e) => e.amount)).toContain(2500)
    expect((await a.read()).entries).toHaveLength(2)
    expect((await a.device()).dirty).toBe(true)
    drive.beforeWrite = undefined
    await synchronize(a, drive, account.id)
    expect(parseLedger(await drive.read('a')).entries).toHaveLength(2)
    expect((await a.device()).dirty).toBe(false)
  })

  it('发现上传前远端版本变化，重新读取并合并所有同名文件', async () => {
    const book = { ...emptyLedger(), entries: [expense('old')] }
    drive.files.set('a', { version: 1, json: JSON.stringify(book) })
    drive.files.set('z', {
      version: 1,
      json: JSON.stringify({ ...book, entries: [expense('duplicate-file')] }),
    })
    let calls = 0
    drive.beforeList = () => {
      if (++calls === 2)
        drive.files.set('a', {
          version: 2,
          json: JSON.stringify({ ...book, entries: [expense('late')] }),
        })
    }
    await synchronize(a, drive, account.id)
    expect((await a.read()).entries.map((x) => x.id)).toEqual(['duplicate-file', 'late', 'old'])
    expect(drive.files.size).toBe(2)
    expect(drive.files.get('z')!.version).toBe(1)
  })

  it('损坏远端或网络错误保留本地，修复服务后可重试', async () => {
    await put(a, expense('safe'))
    drive.files.set('bad', { json: '{}', version: 1 })
    await expect(synchronize(a, drive, account.id)).rejects.toThrow('版本')
    expect(drive.writes).toBe(0)
    drive.files.clear()
    drive.beforeWrite = async () => {
      throw new Error('network unavailable')
    }
    await expect(synchronize(a, drive, account.id)).rejects.toThrow('network')
    expect(await a.device()).toMatchObject({ dirty: true, lastSync: null })
    expect((await a.read()).entries).toEqual([expense('safe')])
    drive.beforeWrite = undefined
    await synchronize(a, drive, account.id)
    expect((await a.device()).dirty).toBe(false)
  })
})

describe('备份、合并与数据库升级', () => {
  function allEntities(): Ledger {
    const revision = ruleRevisionId('salary', '2026-01')
    return {
      ...emptyLedger(),
      entries: [{ ...expense('e'), deleted: true }],
      tags: [{ ...entity('t', time), name: '日常' }],
      configs: [{ ...entity('budget', time), startMonth: '2026-01', openingBalance: -100 }],
      adjustments: [{ ...entity('2026-01', time), month: '2026-01', amount: 60 }],
      rules: [
        {
          ...entity(revision, time),
          planned: true,
          type: 'income',
          enabled: true,
          ruleId: 'salary',
          effectiveMonth: '2026-01',
          amount: 50,
          day: 'last',
          note: '',
          tagIds: [],
        },
      ],
    }
  }
  it('各实体按记录合并，同时间戳以稳定内容排序，不受设备或 JSON 字段顺序影响', () => {
    const left = allEntities()
    const right = structuredClone(left)
    right.tags[0].name = '出行'
    right.rules[0].amount = 80
    right.configs[0].openingBalance = 200
    right.adjustments[0].deleted = true
    right.rules[0].updatedAt = later
    right.configs[0].updatedAt = later
    right.tags[0] = Object.fromEntries(
      Object.entries(right.tags[0]).reverse(),
    ) as (typeof right.tags)[0]
    const result = mergeLedgers(left, right)
    expect(result).toEqual(mergeLedgers(right, left))
    expect(result.rules[0].amount).toBe(80)
    expect(result.configs[0].openingBalance).toBe(200)
    expect(result.adjustments[0].deleted).toBe(true)
    expect(mergeLedgers(result, result)).toEqual(result)
  })
  it('JSON 完整恢复包含删除标记的业务实体，无设备身份；畸形数据整笔拒绝', async () => {
    const a = makeStore()
    const b = makeStore()
    try {
      const original = allEntities()
      await a.bind(account)
      await a.mutate(() => original)
      const raw = await a.exportJSON()
      expect(raw).not.toContain(account.email)
      await b.importJSON(raw)
      expect(fingerprint(await b.read())).toBe(fingerprint(original))
      for (const input of [
        '{',
        JSON.stringify({ ...original, schemaVersion: 3 }),
        JSON.stringify({ ...original, entries: [...original.entries, ...original.entries] }),
        JSON.stringify({ ...original, entries: [{ ...expense('bad'), date: '2026-02-31' }] }),
        JSON.stringify({ ...original, entries: [{ ...expense('bad'), amount: -1 }] }),
        JSON.stringify({ ...original, rules: [{ ...original.rules[0], day: 32 }] }),
        JSON.stringify({
          ...original,
          configs: [{ ...original.configs[0], access_token: 'private' }],
        }),
      ]) {
        await expect(b.importJSON(input)).rejects.toThrow()
        expect(fingerprint(await b.read())).toBe(fingerprint(original))
      }
    } finally {
      await a.delete()
      await b.delete()
    }
  })
  it('从 Dexie v1 直接打开 v3，已有账本保持完整并标记待同步', async () => {
    const name = 'migration-' + crypto.randomUUID()
    const old = new Dexie(name)
    old.version(1).stores({ book: '' })
    await old.table('book').put(legacyBook(), 'main')
    old.close()
    const current = new LedgerStore(name)
    try {
      expect(await current.read()).toEqual({ ...emptyLedger(), ...legacyBook(), schemaVersion: 2 })
      expect(await current.device()).toEqual({ account: null, lastSync: null, dirty: true })
    } finally {
      await current.delete()
    }
  })

  it('Dexie v2 升级与 v1 文件导入结果一致，保留登录、时间和同步状态', async () => {
    const name = 'migration-' + crypto.randomUUID()
    const old = new Dexie(name)
    old.version(2).stores({ book: '', local: '' })
    const device = { account, dirty: false, lastSync: later }
    await old.table('book').put(legacyBook(), 'main')
    await old.table('local').put(device, 'device')
    old.close()
    const current = new LedgerStore(name)
    const imported = makeStore()
    try {
      await imported.importJSON(JSON.stringify(legacyBook()))
      const upgraded = { ...emptyLedger(), ...legacyBook(), schemaVersion: 2 }
      expect(await imported.read()).toEqual(upgraded)
      expect(await current.read()).toEqual(upgraded)
      expect(await current.table('book').get('main')).toEqual(upgraded)
      expect(await current.device()).toEqual(device)
      expect(JSON.parse(await current.exportJSON())).toEqual(upgraded)
    } finally {
      await current.delete()
      await imported.delete()
    }
  })

  it('只含愿望的新账本也标为待同步，往返导出保留付款、划回和平账历史', async () => {
    const db = makeStore()
    try {
      await db.mutate((book) => ({ ...book, wishes: [wish] }))
      await db.bind(account)
      expect((await db.device()).dirty).toBe(true)
      const book = managedBook()
      book.entries.push(payment(plan.id), { ...payment(wish.id), deleted: true })
      book.transfers.push({ ...book.transfers[0], id: 'returned', amount: -200 })
      await db.mutate(() => book)
      const raw = await db.exportJSON()
      expect(parseLedger(raw)).toEqual(book)
      expect(raw).not.toContain(account.email)
      await db.importJSON(raw)
      expect(fingerprint(await db.read())).toEqual(fingerprint(book))
    } finally {
      await db.delete()
    }
  })

  it('拒绝伪装为 v1 的扩展字段、缺失集合、错误日期、失联资金与伪造付款', () => {
    const old = legacyBook()
    const book = managedBook()
    for (const invalid of [
      { ...old, tags: undefined },
      { ...old, plans: [] },
      { ...old, entries: [payment(wish.id)] },
      { ...book, balances: undefined },
      { ...book, wishes: [{ ...wish, closedOn: '2026-01-01' }] },
      { ...book, plans: [{ ...plan, amount: 1.2 }] },
      { ...book, transfers: [{ ...book.transfers[0], amount: 0 }] },
      { ...book, transfers: [{ ...book.transfers[0], wishId: 'wish:missing' }] },
      { ...book, allocations: [{ ...allocation, id: 'random' }] },
      { ...book, allocations: [{ ...allocation, amounts: { 'wish:missing': 500 } }] },
      { ...book, allocations: [{ ...allocation, amounts: { [wish.id]: -100 } }] },
      { ...book, allocations: [{ ...allocation, amounts: { [wish.id]: 1.5 } }] },
      { ...book, balances: [{ ...balance, start: '2026-01-10', end: '2026-01-11' }] },
      { ...book, balances: [{ ...balance, start: '2026-01-08' }] },
      { ...book, balances: [{ ...balance, history: [{ ...balance.history[0], extra: 1 }] }] },
      { ...book, entries: [{ ...payment(plan.id), date: '2026-02-01' }] },
      { ...book, entries: [{ ...payment(wish.id), date: '2026-01-01' }] },
      { ...book, entries: [{ ...payment(wish.id), type: 'refund' }] },
      { ...book, entries: [{ ...payment(wish.id), id: 'random' }] },
      { ...book, entries: [payment('wish:missing')] },
    ]) expect(() => parseLedger(JSON.stringify(invalid))).toThrow()
  })

  it('同日分配时间戳相同也只保留一个确定版本，普通划转按各自 ID 保留', () => {
    const left = managedBook()
    const right = managedBook()
    right.allocations[0] = { ...allocation, amounts: { 'wish:b': 2000, [wish.id]: 1000 } }
    right.transfers[0] = { ...right.transfers[0], id: 't2' }
    const result = mergeLedgers(left, right)
    expect(result).toEqual(mergeLedgers(right, left))
    expect(result.allocations).toHaveLength(1)
    expect([left.allocations, right.allocations]).toContainEqual(result.allocations)
    expect(result.transfers).toHaveLength(2)
    expect(budgetAt(result, date).remaining).toBe(50000 - 10000 - 1000 - 3000)
  })

  it('双端分别用尽额度后保留两笔资金，限制新增；并发划回不透支或抵扣后续划转', () => {
    const base = managedBook()
    base.configs[0].openingBalance = 15000
    base.allocations = []
    base.transfers = []
    const a = transferFunds(base, wish.id, 5000, date, date, 'a')
    const b = transferFunds(base, 'wish:b', 5000, date, date, 'b')
    const result = mergeLedgers(a, b)
    expect(result.transfers).toHaveLength(2)
    expect(budgetAt(result, date).remaining).toBe(-5000)
    expect(savingsAt(result, date).overLimit).toBe(true)
    expect(() => transferFunds(result, wish.id, 1, date, date, 'extra')).toThrow()
    const releaseA = transferFunds(result, wish.id, -5000, date, date, 'return-a')
    const releaseB = transferFunds(result, wish.id, -5000, date, date, 'return-b')
    const resolved = mergeLedgers(releaseA, releaseB)
    expect(budgetAt(resolved, date).remaining).toBe(0)
    expect(savingsAt(resolved, date).wishes.find(row => row.wish.id === wish.id)?.conflict).toBe(true)
    const freed = transferFunds(resolved, 'wish:b', -1000, date, date, 'return-c')
    const next = transferFunds(freed, wish.id, 1000, date, date, 'new')
    expect(budgetAt(next, date).remaining).toBe(0)
  })

  it('补记旧日期与每月预留可导入，异端付款归入同一期，停用保留实付', () => {
    const initial = saveTarget(managedBook(), { ...plan, monthly: true }, date, plan)
    initial.entries.push({ ...payment(plan.id), date: '2026-01-02' })
    const restored = parseLedger(JSON.stringify(initial))
    const february = '2026-02-01'
    const occurrence = planStates(restored, february)[0].plan
    const entry = { ...payment(occurrence.id), date: february }
    const paid = checkPayment(restored, occurrence, entry, february)
    paid.entries = [...paid.entries, entry]
    const second = parseLedger(JSON.stringify(paid))
    second.entries[1] = { ...entry, updatedAt: later, amount: 1700 }
    const merged = mergeLedgers(second, paid)
    expect(merged.plans).toHaveLength(2)
    expect(merged.entries).toHaveLength(2)
    expect(budgetAt(merged, february)).toMatchObject({ reserved: 0, base: -1700 })
    expect(budgetAt(merged, '2026-03-01').reserved).toBe(plan.amount)
    const stopped = saveTarget(restored, { ...occurrence, monthly: false }, february, occurrence)
    const synced = mergeLedgers(merged, stopped)
    expect(budgetAt(synced, february).netSpent).toBe(1700)
    expect(budgetAt(synced, '2026-03-01').reserved).toBe(0)
  })

  it('两端各确认一次相同的计划与愿望，按确定性编号只结算一次', () => {
    const left = managedBook()
    const right = managedBook()
    left.entries = [payment(plan.id), payment(wish.id)]
    right.entries = left.entries.map(row => ({ ...row, amount: 2000, updatedAt: later }))
    const merged = mergeLedgers(left, right)
    expect(merged).toEqual(mergeLedgers(right, left))
    expect(merged.entries).toEqual(right.entries)
    expect(budgetAt(merged, date)).toMatchObject({
      remaining: 46000, reserved: 0, earmarked: 0, netSpent: 4000,
    })
  })

  it('确认与取消竞争时保留实付；编辑与删除竞争时仅由一笔付款决定是否预留', () => {
    const left = managedBook()
    left.entries = [payment(plan.id), payment(wish.id)]
    const cancelled = managedBook()
    cancelled.plans[0] = { ...plan, closedOn: date, updatedAt: later }
    cancelled.wishes[0] = { ...wish, closedOn: date, updatedAt: later }
    const paid = mergeLedgers(left, cancelled)
    expect(paid).toEqual(mergeLedgers(cancelled, left))
    expect(paid.entries).toEqual(left.entries)
    expect(budgetAt(paid, date).remaining).toBe(50000 - 1350 - 1350)

    const edited = { ...left, entries: left.entries.map(e => ({ ...e, amount: 2000, updatedAt: later })) }
    const deleted = { ...left, entries: left.entries.map(e => ({ ...e, deleted: true, updatedAt: later })) }
    const result = mergeLedgers(edited, deleted)
    expect(result).toEqual(mergeLedgers(deleted, edited))
    expect(result.entries).toEqual(deleted.entries)
    expect(budgetAt(result, date).remaining).toBe(50000 - 10000 - 3500)
    expect(mergeLedgers(result, left)).toEqual(result)
  })

  it('解除关联后过时的目标编辑不会重新冻结，非法删除冲突停止合并', () => {
    const left = managedBook()
    left.entries = [expense('payment:' + plan.id)]
    left.plans[0] = { ...plan, closedOn: date }
    const right = managedBook()
    right.plans[0] = { ...plan, updatedAt: later, amount: 20000 }
    const merged = mergeLedgers(left, right)
    expect(merged.plans[0].closedOn).toBe(date)
    expect(budgetAt(merged, date).remaining).toBe(50000 - 1350 - 3500)
    const paid = { ...managedBook(), entries: [payment(plan.id)] }
    right.plans[0].deleted = true
    expect(() => mergeLedgers(paid, right)).toThrow('关联付款')
  })

  it('旧流水编号碰巧与新付款相同时保留原始数据并阻止覆盖', () => {
    const original = expense('payment:' + wish.id)
    const legacy = parseLedger(JSON.stringify({ ...legacyBook(), entries: [original] }))
    expect(legacy.entries).toEqual([original])
    const paid = { ...managedBook(), entries: [{ ...payment(wish.id), updatedAt: later }] }
    expect(() => mergeLedgers(legacy, paid)).toThrow('付款编号')
    expect(() => mergeLedgers(paid, legacy)).toThrow('付款编号')
  })
})
