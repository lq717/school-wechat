import { getErrorMessage } from '../services/service-error'

// 每个页面实例独立跟踪请求；重复刷新和页面卸载后，旧请求不能更新界面。
const versions = new WeakMap<object, number>()
export function invalidateResource(owner: object): void {
  versions.set(owner, (versions.get(owner) || 0) + 1)
}
export async function loadResource<T>(
  owner: object,
  request: () => Promise<T>,
  update: (data: Record<string, unknown>) => void,
  present: (value: T) => Record<string, unknown>,
  options: { silent?: boolean } = {},
): Promise<void> {
  const version = (versions.get(owner) || 0) + 1
  versions.set(owner, version)
  update(options.silent ? { refreshing: true, refreshError: '' } : { loading: true, error: '', refreshError: '' })
  try {
    const value = await request()
    if (versions.get(owner) === version) update({ ...present(value), loading: false, refreshing: false, refreshError: '' })
  } catch (error) {
    if (versions.get(owner) === version) update(options.silent ? { refreshing: false, refreshError: getErrorMessage(error) } : { loading: false, refreshing: false, error: getErrorMessage(error) })
  }
}

