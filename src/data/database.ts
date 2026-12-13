import Dexie, { liveQuery, type Table } from 'dexie'
import { emptyLedger, type Ledger } from '../domain'
import {
  canonical,
  fingerprint,
  hasRecords,
  mergeLedgers,
  parseLedger,
  upgradeLedger,
  validateLedger,
} from './snapshot'

export interface Account {
  id: string
  email: string
}
export interface DeviceState {
  account: Account | null
  lastSync: string | null
  dirty: boolean
}
const initialDevice = (): DeviceState => ({ account: null, lastSync: null, dirty: false })

/** Only the ledger table is portable. Device-specific binding/status is never exported. */
export class LedgerStore extends Dexie {
  private book!: Table<Ledger, string>
  private local!: Table<DeviceState, string>

  constructor(name = 'cn.daily-budget.pwa.ledger') {
    super(name)
    this.version(1).stores({ book: '' })
    this.version(2)
      .stores({ book: '', local: '' })
      .upgrade(async (tx) => {
        const existing = await tx.table('book').get('main')
        if (existing) await tx.table('local').put({ ...initialDevice(), dirty: true }, 'device')
      })
    this.version(3)
      .stores({ book: '', local: '' })
      .upgrade(async (tx) => {
        const book = tx.table('book')
        const existing = await book.get('main')
        if (existing !== undefined) await book.put(upgradeLedger(existing), 'main')
      })
  }

  async read(): Promise<Ledger> {
    const book = await this.book.get('main')
    if (book === undefined) return emptyLedger()
    // Dexie may open a newer IndexedDB version. Fail closed before export or sync.
    return upgradeLedger(book)
  }
  async device(): Promise<DeviceState> {
    return (await this.local.get('device')) ?? initialDevice()
  }
  subscribe(next: (book: Ledger) => void, error?: (err: unknown) => void) {
    const subscription = liveQuery(() => this.read()).subscribe({ next, error })
    return () => subscription.unsubscribe()
  }
  watchDevice(next: (device: DeviceState) => void, error?: (err: unknown) => void) {
    const subscription = liveQuery(() => this.device()).subscribe({ next, error })
    return () => subscription.unsubscribe()
  }

  async mutate(edit: (book: Ledger) => Ledger): Promise<void> {
    await this.transaction('rw', this.book, this.local, async () => {
      const book = await this.read()
      const before = canonical(book)
      const next = edit(book)
      if (canonical(next) === before) return
      validateLedger(next)
      await this.book.put(next, 'main')
      await this.local.put({ ...(await this.device()), dirty: true }, 'device')
    })
  }
  async exportJSON() {
    return JSON.stringify(await this.read(), null, 2)
  }
  async importJSON(raw: string) {
    const incoming = parseLedger(raw)
    await this.mutate((book) => mergeLedgers(book, incoming))
  }

  async bind(account: Account | null) {
    await this.transaction('rw', this.book, this.local, async () => {
      const device = await this.device()
      if (device.account && account && device.account.id !== account.id) {
        throw new Error('所选账号与当前绑定不同，请先断开连接后再切换账号。')
      }
      if (account?.id === device.account?.id) return
      const book = await this.read()
      await this.local.put({ account, lastSync: null, dirty: hasRecords(book) }, 'device')
    })
  }

  /** Re-read local inside the write transaction: edits during upload stay on this device. */
  async acceptSync(uploaded: Ledger, accountId: string) {
    await this.transaction('rw', this.book, this.local, async () => {
      const device = await this.device()
      if (device.account?.id !== accountId) throw new Error('同步期间账号已改变，请重新同步。')
      const latest = await this.read()
      const merged = mergeLedgers(latest, uploaded)
      if (fingerprint(latest) !== fingerprint(merged)) await this.book.put(merged, 'main')
      await this.local.put(
        {
          ...device,
          lastSync: new Date().toISOString(),
          dirty: fingerprint(merged) !== fingerprint(uploaded),
        },
        'device',
      )
    })
  }
}

export const store = new LedgerStore()
