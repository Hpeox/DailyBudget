import { useEffect, useState } from 'react'
export type Theme = 'dark' | 'light' | 'system'
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => {
    const value = localStorage.getItem('daily-budget-theme')
    return value === 'light' || value === 'system' ? value : 'dark'
  })
  useEffect(() => {
    const system = matchMedia('(prefers-color-scheme: light)')
    const apply = () => {
      const light = theme === 'light' || (theme === 'system' && system.matches)
      document.documentElement.dataset.theme = light ? 'light' : 'dark'
      document
        .querySelector('meta[name=theme-color]')
        ?.setAttribute('content', light ? '#f7f7f9' : '#17181b')
    }
    apply()
    localStorage.setItem('daily-budget-theme', theme)
    system.addEventListener('change', apply)
    return () => system.removeEventListener('change', apply)
  }, [theme])
  return [theme, setTheme] as const
}
