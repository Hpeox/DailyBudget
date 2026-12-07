import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { emptyLedger, entity, ruleRevisionId, type Entry, type Ledger } from '../domain'
import { LedgerStore } from './database'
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
        JSON.stringify({ ...original, schemaVersion: 2 }),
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
  it('从 Dexie v1 打开 v2，已有账本保持完整并标记待同步', async () => {
    const name = 'migration-' + crypto.randomUUID()
    const old = new Dexie(name)
    old.version(1).stores({ book: '' })
    await old.table('book').put(allEntities(), 'main')
    old.close()
    const current = new LedgerStore(name)
    try {
      expect(await current.read()).toEqual(allEntities())
      expect(await current.device()).toEqual({ account: null, lastSync: null, dirty: true })
    } finally {
      await current.delete()
    }
  })
})
