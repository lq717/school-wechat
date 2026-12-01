import {
  CalendarIcon,
  ChartBarIcon,
  UserIcon,
  FileImportIcon,
  HomeIcon,
  ViewListIcon,
} from 'tdesign-icons-vue-next'
import Accounts from '../views/Accounts.vue'
import Overview from '../views/Overview.vue'
import Sessions from '../views/Sessions.vue'
import Bookings from '../views/Bookings.vue'
import Students from '../views/Students.vue'
import Results from '../views/Results.vue'
import ImportResults from '../views/ImportResults.vue'
import Exemptions from '../views/Exemptions.vue'

export const pages = [
  {id:'accounts',title:'账号管理',icon:UserIcon,component:Accounts,cacheName:'AccountsPage'},
  {
    id: 'overview',
    title: '工作概览',
    icon: HomeIcon,
    component: Overview,
    cacheName: 'OverviewPage',
  },
  {
    id: 'sessions',
    title: '场次配置',
    icon: CalendarIcon,
    component: Sessions,
    cacheName: 'SessionsPage',
  },
  {
    id: 'bookings',
    title: '预约查询',
    icon: ViewListIcon,
    component: Bookings,
    cacheName: 'BookingsPage',
  },
  {
    id: 'students',
    title: '学生名单',
    icon: UserIcon,
    component: Students,
    cacheName: 'StudentsPage',
  },
  {
    id: 'results',
    title: '成绩管理',
    icon: ChartBarIcon,
    component: Results,
    cacheName: 'ResultsPage',
  },
  {
    id: 'import',
    title: '成绩导入',
    icon: FileImportIcon,
    component: ImportResults,
    cacheName: 'ImportPage',
  },
  {
    id: 'exemptions',
    title: '免测审核',
    icon: ViewListIcon,
    component: Exemptions,
    cacheName: 'ExemptionsPage',
  },
] as const
export type PageId = (typeof pages)[number]['id']
export function isPageId(value: unknown): value is PageId {
  return pages.some((page) => page.id === value)
}
