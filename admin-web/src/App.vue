<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import {
  ChartBarIcon,
  LogoutIcon,
  MenuFoldIcon,
  MenuUnfoldIcon,
  FullscreenIcon,
  SettingIcon,
  MoonIcon,
  SunnyIcon,
} from 'tdesign-icons-vue-next'
import { MessagePlugin } from 'tdesign-vue-next'
import RefreshButton from './components/RefreshButton.vue'
import {pendingResourceRequests} from './composables/resource'
import Login from './views/Login.vue'
import { restoreSession, logout as serverLogout } from './services/auth'
import WorkspaceTabs from './layout/WorkspaceTabs.vue'
import AppearanceSettings from './layout/AppearanceSettings.vue'
import { pages, isPageId } from './workspace/pages'
import type { PageId } from './workspace/pages'
import { useWorkTabs } from './composables/work-tabs'
import { useAppearance } from './composables/appearance'
import { provideLeaveProtection } from './composables/leave-protection'
const registry = provideLeaveProtection()
const {
  preferences,
  dark,
  toggleTheme,
  reset: resetAppearance,
} = useAppearance()
const { opened, tabs, cacheNames, refreshing, open, close, refresh, reset } =
  useWorkTabs()
const settings = ref(false),
  leaveDialog = ref(false),
  affected = ref<PageId[]>([])
const dirtyIds = computed(() =>
  [...registry]
    .filter(([, state]) => state.dirty || state.busy)
    .map(([id]) => id as PageId),
)
const busy = computed(() => affected.value.some((id) => registry.get(id)?.busy))
let pending: (() => void) | null = null
function protect(ids: PageId[], action: () => void) {
  if (ids.some((id) => dirtyIds.value.includes(id))) {
    affected.value = ids
    pending = action
    leaveDialog.value = true
  } else action()
}
function stay() {
  leaveDialog.value = false
  pending = null
}
function discard() {
  if (busy.value) return
  const action = pending
  stay()
  action?.()
}
function beforeUnload(event: BeforeUnloadEvent) {
  if (dirtyIds.value.length) {
    event.preventDefault()
    event.returnValue = ''
  }
}
const entered = ref(false),
  page = ref('overview')
let entryVersion = 0
const initial = location.hash.slice(1)
let destination: PageId = isPageId(initial) ? initial : 'overview'
const current = computed(
  () => pages.find((item) => item.id === page.value) || pages[0],
)
const positions = new Map<PageId, number>()
function activate(id: PageId, replace = false) {
  positions.set(current.value.id, window.scrollY)
  open(id)
  page.value = id
  history[replace ? 'replaceState' : 'pushState'](null, '', '#' + id)
  void nextTick(() => {
    if (page.value === id) window.scrollTo(0, positions.get(id) || 0)
  })
}
function navigate(value: unknown) {
  if (isPageId(value) && value !== page.value) activate(value)
}
function syncHash() {
  const value = location.hash.slice(1)
  if (!entered.value) {
    if (isPageId(value)) destination = value
    page.value = 'login'
    history.replaceState(null, '', '#login')
    return
  }
  if (value === 'login') {
    protect([...opened.value], completeLogout)
    history.replaceState(null, '', '#' + page.value)
    return
  }
  activate(isPageId(value) ? value : 'overview', true)
}
function enter() {
  entryVersion++
  entered.value = true
  activate(destination, true)
}
function closeTabs(ids: PageId[]) {
  const targets = ids.filter((id) => id !== 'overview')
  protect(targets, () => {
    const next = close(targets, current.value.id)
    targets.forEach((id) => positions.delete(id))
    activate(next, true)
  })
}
function refreshPage() {
  const id = current.value.id
  protect([id], () => {
    positions.delete(id)
    void refresh(id)
  })
}
function completeLogout() {
  entryVersion++
  void serverLogout().catch(() => {})
  entered.value = false
  settings.value = false
  destination = 'overview'
  reset()
  positions.clear()
  page.value = 'login'
  history.replaceState(null, '', '#login')
}
function logout() {
  protect([...opened.value], completeLogout)
}
async function fullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  } catch {
    void MessagePlugin.warning('当前浏览器暂不支持全屏，请使用浏览器全屏功能')
  }
}
onMounted(async () => {
  const version = entryVersion, restored = await restoreSession()
  if (entryVersion === version) entered.value = restored
  syncHash()
  window.addEventListener('hashchange', syncHash)
  window.addEventListener('beforeunload', beforeUnload)
})
onUnmounted(() => {
  window.removeEventListener('hashchange', syncHash)
  window.removeEventListener('beforeunload', beforeUnload)
})
</script>
<template>
  <Login v-if="!entered" @enter="enter" />
  <div
    v-else
    class="app-shell"
    :class="{
      'sidebar-collapsed': preferences.collapsed,
      'content-contained': !preferences.wide,
    }"
  >
    <aside class="sidebar">
      <div class="brand">
        <span class="brand-symbol"><ChartBarIcon size="25" /></span>
        <div>校园体测<small>管理后台</small></div>
      </div>
      <div class="sidebar-caption">体测业务管理</div>
      <t-menu
        width="100%"
        :collapsed="preferences.collapsed"
        :value="current.id"
        @change="navigate"
        ><t-menu-item v-for="item in pages" :key="item.id" :value="item.id"
          ><template #icon><component :is="item.icon" /></template
          >{{ item.title }}</t-menu-item
        ></t-menu
      >
      <div class="sidebar-note">
        <span class="status-dot"></span>学生体质健康测试系统
      </div>
    </aside>
    <div class="main-shell">
      <header class="topbar">
        <div class="header-navigation">
          <t-button
            variant="text"
            theme="default"
            shape="square"
            aria-label="折叠侧栏"
            @click="preferences.collapsed = !preferences.collapsed"
            ><component
              :is="
                preferences.collapsed ? MenuUnfoldIcon : MenuFoldIcon
              " /></t-button
          ><t-breadcrumb
            ><t-breadcrumb-item>管理工作台</t-breadcrumb-item
            ><t-breadcrumb-item>{{
              current.title
            }}</t-breadcrumb-item></t-breadcrumb
          >
        </div>
        <div class="header-tools">
          <t-tooltip content="刷新当前页"
            ><RefreshButton icon-only variant="text" theme="default" shape="square" aria-label="刷新当前页" :loading="pendingResourceRequests>0 || refreshing===current.id" @click="refreshPage" />
          </t-tooltip>
          <t-tooltip content="全屏"
            ><t-button
              variant="text"
              theme="default"
              shape="square"
              aria-label="切换全屏"
              @click="fullscreen"
              ><FullscreenIcon /></t-button
          ></t-tooltip>
          <t-tooltip content="切换主题"
            ><t-button
              variant="text"
              theme="default"
              shape="square"
              aria-label="切换主题"
              @click="toggleTheme"
              ><component :is="dark ? SunnyIcon : MoonIcon" /></t-button
          ></t-tooltip>
          <t-tooltip content="界面设置"
            ><t-button
              variant="text"
              theme="default"
              shape="square"
              aria-label="界面设置"
              @click="settings = true"
              ><SettingIcon /></t-button
          ></t-tooltip>
          <span class="staff-name">体测管理员</span
          ><t-button variant="text" theme="default" @click="logout"
            ><template #icon><LogoutIcon /></template>退出登录</t-button
          >
        </div>
      </header>
      <WorkspaceTabs
        :tabs="tabs"
        :active="current.id"
        :dirty-ids="dirtyIds"
        @select="navigate"
        @close="closeTabs"
        @refresh="refreshPage"
        @close-others="closeTabs(opened.filter((id) => id !== current.id))"
        @close-all="closeTabs([...opened])"
      />
      <main>
        <KeepAlive :include="cacheNames"
          ><component
            v-if="refreshing !== current.id"
            :is="current.component"
            :key="current.id"
            @navigate="navigate"
        /></KeepAlive>
      </main>
      <footer v-if="preferences.showFooter">
        校园体育 · 科学体测 · 健康校园
      </footer>
    </div>
  </div>
  <AppearanceSettings
    v-model:visible="settings"
    v-model:theme="preferences.theme"
    v-model:accent="preferences.accent"
    v-model:show-footer="preferences.showFooter"
    v-model:wide="preferences.wide"
    @reset="resetAppearance"
  />
  <t-dialog
    :visible="leaveDialog"
    header="丢弃未提交内容？"
    :confirm-btn="{ content: '离开并丢弃', disabled: busy }"
    cancel-btn="继续编辑"
    :close-on-overlay-click="false"
    @confirm="discard"
    @close="stay"
    >{{
      busy
        ? '正在处理文件，请等待处理完成。'
        : '相关页签有尚未提交的批次信息或成绩文件，本次操作会丢弃这些内容。'
    }}</t-dialog
  >
</template>
