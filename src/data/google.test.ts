import { afterEach, expect, it, vi } from 'vitest'
import { emptyLedger } from '../domain'
import { authorizedDrive, clearToken, GoogleDrive } from './google'

afterEach(() => {
  clearToken()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it('Drive REST 遍历 appDataFolder 分页、下载、以 multipart 创建并以 media 更新', async () => {
  const replies = [
    { files: [{ id: 'a', version: '1' }], nextPageToken: 'next' },
    { files: [{ id: 'b', version: '3' }] },
    emptyLedger(),
    { id: 'new', version: '1' },
    { id: 'new', version: '2' },
  ]
  const fetcher = vi.fn(async (_url: string, _init: RequestInit) => Response.json(replies.shift()))
  vi.stubGlobal('fetch', fetcher)
  const drive = new GoogleDrive('memory-only-token')
  expect(await drive.list()).toHaveLength(2)
  expect(JSON.parse(await drive.read('a'))).toEqual(emptyLedger())
  expect(await drive.write(null, emptyLedger())).toEqual({ id: 'new', version: '1' })
  expect(await drive.write('new', emptyLedger())).toEqual({ id: 'new', version: '2' })
  const calls = fetcher.mock.calls
  const query = new URL(calls[0][0]).searchParams
  expect(query.get('spaces')).toBe('appDataFolder')
  expect(query.get('q')).toContain('daily-budget-ledger.json')
  expect(new URL(calls[1][0]).searchParams.get('pageToken')).toBe('next')
  expect(calls[2][0]).toContain('/files/a?alt=media')
  expect(calls[3][0]).toContain('uploadType=multipart')
  expect(calls[3][1].method).toBe('POST')
  expect(calls[3][1].body).toContain('"parents":["appDataFolder"]')
  expect(calls[4][1].method).toBe('PATCH')
  expect(calls[4][1].body).toBe(JSON.stringify(emptyLedger()))
  expect(
    calls.every(
      ([, init]) =>
        (init.headers as Record<string, string>).Authorization === 'Bearer memory-only-token',
    ),
  ).toBe(true)
})

it('GIS 首选账号、复用内存令牌、到期低交互、重新授权和账号核对', async () => {
  vi.stubEnv('VITE_GOOGLE_CLIENT_ID', 'public.apps.googleusercontent.com')
  vi.stubGlobal('navigator', { onLine: true })
  const scope = 'https://www.googleapis.com/auth/drive.appdata'
  const bound = { id: '1', email: 'self@example.invalid' }
  let ttl = 3600
  const seen: { scope: string; prompt: string; login_hint?: string }[] = []
  interface RequestConfig {
    scope: string
    prompt: string
    login_hint?: string
    callback: (token: unknown) => void
  }
  vi.stubGlobal('window', {
    google: {
      accounts: {
        oauth2: {
          initTokenClient(config: RequestConfig) {
            seen.push(config)
            return {
              requestAccessToken() {
                config.callback({ access_token: 'access', expires_in: ttl, scope })
              },
            }
          },
        },
      },
    },
  })
  let permissionId = '1'
  const fetcher = vi.fn(async () =>
    Response.json({ user: { permissionId, emailAddress: bound.email } }),
  )
  vi.stubGlobal('fetch', fetcher)
  expect((await authorizedDrive(null, true)).account).toEqual(bound)
  await authorizedDrive(bound, false)
  expect(seen.map((c) => c.prompt)).toEqual(['select_account'])
  expect(fetcher).toHaveBeenCalledTimes(2)
  ttl = 0
  await authorizedDrive(bound, true)
  await authorizedDrive(bound, false)
  expect(seen.map((c) => c.prompt)).toEqual(['select_account', 'consent', 'none'])
  expect(seen[2]).toMatchObject({ login_hint: bound.email, scope })
  permissionId = '2'
  await expect(authorizedDrive(bound, false)).rejects.toThrow('账号与本设备绑定的账号不同')
})
