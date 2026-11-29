import { computed, onUnmounted, reactive, ref, watchEffect } from 'vue'
export type ThemeMode = 'light' | 'dark' | 'system'
export type Accent = 'blue' | 'green' | 'purple'
interface Preferences {
  theme: ThemeMode
  accent: Accent
  collapsed: boolean
  showFooter: boolean
  wide: boolean
}
const key = 'fitness-admin-appearance-v1'
const defaults: Preferences = {
  theme: 'light',
  accent: 'blue',
  collapsed: false,
  showFooter: true,
  wide: true,
}
function restore(): Preferences {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key) || '{}')
    const item =
      raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
    return {
      theme: ['light', 'dark', 'system'].includes(item.theme as string)
        ? (item.theme as ThemeMode)
        : 'light',
      accent: ['blue', 'green', 'purple'].includes(item.accent as string)
        ? (item.accent as Accent)
        : 'blue',
      collapsed: typeof item.collapsed === 'boolean' ? item.collapsed : false,
      showFooter: typeof item.showFooter === 'boolean' ? item.showFooter : true,
      wide: typeof item.wide === 'boolean' ? item.wide : true,
    }
  } catch {
    return { ...defaults }
  }
}
const colors = {
  blue: {
    light: ['#2468e8', '#4982ee', '#1b51c2', '#eef4ff'],
    dark: ['#7aa7ff', '#9abbff', '#568cf0', '#203151'],
  },
  green: {
    light: ['#168676', '#249c8a', '#116a5e', '#eaf5f0'],
    dark: ['#53c4ad', '#7bd7c5', '#32a98f', '#183a33'],
  },
  purple: {
    light: ['#7953c8', '#916de0', '#623eac', '#f1edfa'],
    dark: ['#b29ae8', '#c4b0f1', '#987ad8', '#332a49'],
  },
}
export function useAppearance() {
  const preferences = reactive(restore()),
    query = window.matchMedia('(prefers-color-scheme: dark)'),
    systemDark = ref(query.matches)
  const dark = computed(
    () =>
      preferences.theme === 'dark' ||
      (preferences.theme === 'system' && systemDark.value),
  )
  const changed = (event: MediaQueryListEvent) => {
    systemDark.value = event.matches
  }
  query.addEventListener('change', changed)
  onUnmounted(() => query.removeEventListener('change', changed))
  watchEffect(() => {
    const root = document.documentElement
    root.setAttribute('theme-mode', dark.value ? 'dark' : 'light')
    root.style.colorScheme = dark.value ? 'dark' : 'light'
    const palette = colors[preferences.accent][dark.value ? 'dark' : 'light']
    for (const [i, name] of [
      '--td-brand-color',
      '--td-brand-color-hover',
      '--td-brand-color-active',
      '--td-brand-color-light',
    ].entries())
      root.style.setProperty(name, palette[i]!)
    try {
      localStorage.setItem(key, JSON.stringify(preferences))
    } catch {
      /* 外观持久化可选 */
    }
  })
  function toggleTheme() {
    preferences.theme = dark.value ? 'light' : 'dark'
  }
  function reset() {
    Object.assign(preferences, defaults)
  }
  return { preferences, dark, toggleTheme, reset }
}
