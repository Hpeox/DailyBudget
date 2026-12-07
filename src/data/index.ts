import { store } from './database'
import { authorizedDrive, clearToken } from './google'
import { synchronize } from './sync'

export { store }
export type { Account, DeviceState } from './database'

let busy = false
async function exclusive(action: () => Promise<void>) {
  const message = '已有 Google Drive 操作进行中，请稍后重试。'
  if (busy) throw new Error(message)
  busy = true
  try {
    if (!navigator.locks) return await action()
    await navigator.locks.request('cn.daily-budget.drive', { ifAvailable: true }, async (lock) => {
      if (!lock) throw new Error(message)
      await action()
    })
  } finally {
    busy = false
  }
}

export function connectDrive() {
  return exclusive(async () => {
    const { account: bound } = await store.device()
    const { account } = await authorizedDrive(bound, true)
    await store.bind(account)
  })
}
export const reauthorizeDrive = connectDrive

export function syncDrive() {
  return exclusive(async () => {
    const { account: bound } = await store.device()
    if (!bound) throw new Error('请先连接 Google Drive 账号。')
    const { drive, account } = await authorizedDrive(bound, false)
    await synchronize(store, drive, account.id)
  })
}

export function disconnectDrive() {
  return exclusive(async () => {
    clearToken()
    await store.bind(null)
  })
}
