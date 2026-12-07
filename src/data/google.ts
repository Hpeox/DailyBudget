import type { Ledger } from '../domain'
import type { Account } from './database'
import { RemoteChanged, type Drive, type RemoteFile } from './sync'

const scope = 'https://www.googleapis.com/auth/drive.appdata'
const api = 'https://www.googleapis.com/drive/v3'
const uploads = 'https://www.googleapis.com/upload/drive/v3'
const filename = 'daily-budget-ledger.json'

interface TokenResponse {
  access_token?: string
  expires_in?: number
  scope?: string
  error?: string
}
interface OAuth {
  initTokenClient(config: {
    client_id: string
    scope: string
    prompt: string
    login_hint?: string
    include_granted_scopes: boolean
    callback: (reply: TokenResponse) => void
    error_callback: (error: { type: string }) => void
  }): { requestAccessToken(): void }
}
type GoogleWindow = Window & { google?: { accounts?: { oauth2?: OAuth } } }
let loading: Promise<OAuth> | undefined
let cached: { token: string; expires: number } | undefined

function loadGoogle(): Promise<OAuth> {
  const w = window as GoogleWindow
  const loaded = w.google?.accounts?.oauth2
  if (loaded) return Promise.resolve(loaded)
  if (!loading)
    loading = new Promise<OAuth>((resolve, reject) => {
      const script = document.createElement('script')
      const fail = () => {
        clearTimeout(timer)
        script.remove()
        loading = undefined
        reject(new Error('无法加载 Google 授权服务，请检查网络后重试。'))
      }
      const timer = window.setTimeout(fail, 18000)
      script.src = 'https://accounts.google.com/gsi/client'
      script.async = true
      script.onload = () => {
        const library = w.google?.accounts?.oauth2
        if (!library) return fail()
        clearTimeout(timer)
        resolve(library)
      }
      script.onerror = fail
      document.head.append(script)
    })
  return loading
}

export function clearToken() {
  cached = undefined
}

export async function authorizedDrive(bound: Account | null, interactive: boolean) {
  const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim()
  if (!clientId)
    throw new Error('此版本尚未配置 VITE_GOOGLE_CLIENT_ID，请按 README 配置并重新构建。')
  if (!navigator.onLine) throw new Error('当前离线，联网后可重试同步。')
  if (interactive || !cached || cached.expires <= Date.now()) {
    const oauth = await loadGoogle()
    const reply = await new Promise<TokenResponse>((resolve, reject) => {
      const client = oauth.initTokenClient({
        client_id: clientId,
        scope,
        include_granted_scopes: false,
        prompt: !bound ? 'select_account' : interactive ? 'consent' : 'none',
        login_hint: bound?.email,
        callback: (response) => {
          if (
            response.error ||
            !response.access_token ||
            !response.scope?.split(' ').includes(scope)
          ) {
            const advice =
              response.error === 'access_denied'
                ? '授权已取消或未授予 Drive 权限。'
                : '需要重新授权 Google 账号。'
            reject(new Error(advice + ' 请点击重新授权后重试。'))
          } else resolve(response)
        },
        error_callback: (error) => {
          reject(
            new Error(
              error.type === 'popup_closed'
                ? '授权窗口已关闭，可重新连接。'
                : 'Google 授权弹窗未能打开，请允许弹窗后重新授权。',
            ),
          )
        },
      })
      client.requestAccessToken()
    })
    cached = {
      token: reply.access_token!,
      expires: Date.now() + (Number(reply.expires_in ?? 0) - 60) * 1000,
    }
  }
  const drive = new GoogleDrive(cached.token)
  const account = await drive.account()
  if (bound && bound.id !== account.id) {
    clearToken()
    throw new Error('Google 账号与本设备绑定的账号不同，请重新授权绑定账号，或先断开连接再切换。')
  }
  return { drive, account }
}

function remoteFile(value: RemoteFile): RemoteFile {
  if (
    !value ||
    typeof value.id !== 'string' ||
    !value.id ||
    typeof value.version !== 'string' ||
    !value.version
  ) {
    throw new Error('Google Drive 返回的文件版本不完整，请重试。')
  }
  return { id: value.id, version: value.version }
}

export class GoogleDrive implements Drive {
  constructor(private readonly token: string) {}

  private async request(url: string, init: RequestInit = {}) {
    let response: Response
    try {
      response = await fetch(url, {
        ...init,
        headers: { ...init.headers, Authorization: 'Bearer ' + this.token },
        cache: 'no-store',
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(45000),
      })
    } catch {
      throw new Error('无法连接 Google Drive，请检查网络后重试。')
    }
    if (response.status === 401) {
      clearToken()
      throw new Error('Google 授权已失效，请重新授权后重试。')
    }
    if (response.status === 404 || response.status === 412)
      throw new RemoteChanged('云端文件已变化。')
    if (response.status === 403)
      throw new Error('Google Drive 拒绝访问，请检查 Drive API、授权权限与账号设置。')
    if (!response.ok)
      throw new Error(`Google Drive 请求失败（HTTP ${response.status}），请稍后重试。`)
    return response
  }
  async account(): Promise<Account> {
    const data = await (
      await this.request(api + '/about?fields=user(permissionId,emailAddress)')
    ).json()
    if (
      typeof data.user?.permissionId !== 'string' ||
      !data.user.permissionId ||
      typeof data.user.emailAddress !== 'string' ||
      !data.user.emailAddress
    ) {
      throw new Error('无法核实 Google 账号身份，请重新授权。')
    }
    return { id: data.user.permissionId, email: data.user.emailAddress }
  }
  async list() {
    const files: RemoteFile[] = []
    const params = new URLSearchParams({
      spaces: 'appDataFolder',
      q: `trashed = false and name = '${filename}'`,
      fields: 'nextPageToken,incompleteSearch,files(id,version)',
      pageSize: '100',
    })
    do {
      const page = await (await this.request(api + '/files?' + params)).json()
      if (page.incompleteSearch || !Array.isArray(page.files))
        throw new Error('云端文件列表不完整，请重试。')
      files.push(...page.files.map(remoteFile))
      if (!page.nextPageToken) break
      params.set('pageToken', page.nextPageToken)
    } while (true)
    return files
  }
  async read(id: string) {
    return (await this.request(api + '/files/' + encodeURIComponent(id) + '?alt=media')).text()
  }
  async write(id: string | null, book: Ledger) {
    const json = JSON.stringify(book)
    if (id) {
      const url =
        uploads + '/files/' + encodeURIComponent(id) + '?uploadType=media&fields=id,version'
      return remoteFile(
        await (
          await this.request(url, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: json,
          })
        ).json(),
      )
    }
    const boundary = 'daily_budget_' + crypto.randomUUID()
    const metadata = JSON.stringify({
      name: filename,
      mimeType: 'application/json',
      parents: ['appDataFolder'],
    })
    const body = [
      '--' + boundary,
      'Content-Type: application/json; charset=UTF-8',
      '',
      metadata,
      '--' + boundary,
      'Content-Type: application/json; charset=UTF-8',
      '',
      json,
      '--' + boundary + '--',
      '',
    ].join('\r\n')
    return remoteFile(
      await (
        await this.request(uploads + '/files?uploadType=multipart&fields=id,version', {
          method: 'POST',
          headers: { 'Content-Type': 'multipart/related; boundary=' + boundary },
          body,
        })
      ).json(),
    )
  }
}
