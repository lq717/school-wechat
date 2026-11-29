// 仅页面可见时刷新；隐藏或卸载后移除计时器。
const timers=new WeakMap<object,number>()
export function stopRefresh(owner: object): void {
  const timer=timers.get(owner)
  if (timer!==undefined) clearInterval(timer)
  timers.delete(owner)
}
export function startRefresh(owner: object, refresh:()=>void): void {
  stopRefresh(owner)
  timers.set(owner,setInterval(refresh,30000))
}
