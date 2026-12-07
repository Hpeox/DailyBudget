import { useSyncExternalStore } from 'react'

interface InstallPrompt extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: string }>
}
let installEvent: InstallPrompt | undefined
let registration: ServiceWorkerRegistration | undefined
let waiting = false
let applying = false
let offlineReady = false
let failure = ''
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((fn) => fn())
const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault()
  installEvent = event as InstallPrompt
  emit()
})
window.addEventListener('appinstalled', () => {
  installEvent = undefined
  emit()
})
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (applying) location.reload()
  })
  navigator.serviceWorker
    .register(import.meta.env.BASE_URL + 'sw.js', {
      scope: import.meta.env.BASE_URL,
      updateViaCache: 'none',
    })
    .then((reg) => {
      registration = reg
      const inspect = () => {
        waiting = !!reg.waiting && !!navigator.serviceWorker.controller
        emit()
      }
      inspect()
      reg.addEventListener('updatefound', () =>
        reg.installing?.addEventListener('statechange', inspect),
      )
      navigator.serviceWorker.ready.then(() => {
        offlineReady = true
        emit()
      })
    })
    .catch(() => {
      failure = '离线缓存注册失败，请联网重新打开'
      emit()
    })
}
export function usePwa() {
  useSyncExternalStore(subscribe, () => [!!installEvent, waiting, offlineReady, failure].join('|'))
  return {
    canInstall: !!installEvent,
    waiting,
    offlineReady,
    failure,
    async install() {
      if (installEvent) {
        await installEvent.prompt()
        await installEvent.userChoice
        installEvent = undefined
        emit()
      }
    },
    async check() {
      if (!registration) throw Error('生产版联网打开后可检查更新')
      await registration.update()
    },
    apply() {
      if (registration?.waiting) {
        applying = true
        registration.waiting.postMessage('APPLY_UPDATE')
      }
    },
  }
}
