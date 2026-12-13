import { dueEntries, emptyLedger, todayLocal, type Ledger } from '../domain'
import type { LedgerStore } from './database'
import { fingerprint, mergeLedgers, parseSnapshot } from './snapshot'

export interface RemoteFile {
  id: string
  version: string
}
export interface Drive {
  list(): Promise<RemoteFile[]>
  read(id: string): Promise<string>
  write(id: string | null, book: Ledger): Promise<RemoteFile>
}
export class RemoteChanged extends Error {}

function inventory(files: RemoteFile[]) {
  return JSON.stringify(
    files.map((f) => [f.id, f.version]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  )
}

/** The provider doesn't promise atomic conditional writes. Re-list just before and after upload. */
export async function synchronize(db: LedgerStore, drive: Drive, accountId: string) {
  let gathered = emptyLedger()
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      if ((await db.device()).account?.id !== accountId)
        throw new Error('Google 账号未绑定或已切换。')
      const files = (await drive.list()).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      let primary: ReturnType<typeof parseSnapshot> | undefined
      // Preserve and merge every same-name file, including simultaneous first-time uploads.
      // Write the stable primary only; never delete the other copies.
      for (const file of files) {
        const snapshot = parseSnapshot(await drive.read(file.id))
        primary ??= snapshot
        gathered = mergeLedgers(gathered, snapshot.book)
      }
      const upload = mergeLedgers(gathered, await db.read())
      upload.entries = upload.entries.concat(dueEntries(upload, todayLocal()))
      if (inventory(await drive.list()) !== inventory(files)) continue
      if (!primary || primary.upgraded || fingerprint(primary.book) !== fingerprint(upload)) {
        const written = await drive.write(files[0]?.id ?? null, upload)
        const expected = [written, ...files.slice(1)]
        if (inventory(await drive.list()) !== inventory(expected)) {
          gathered = upload
          continue
        }
      }
      await db.acceptSync(upload, accountId)
      return
    } catch (error) {
      if (!(error instanceof RemoteChanged)) throw error
    }
  }
  throw new Error('云端文件在同步期间持续变化，请等其他设备完成后再试。')
}
