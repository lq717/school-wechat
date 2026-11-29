// 只允许枚举元数据；不记录 message、stack、SQL、请求体或令牌。
export function diagnostic(event:string,error:unknown,extra: { requestId?:string; durationMs?:number }={}) {
  const code=(error as {code?:unknown}|null)?.code
  console.error(JSON.stringify({event,code:typeof code==='string'&&/^[A-Z0-9_]{1,48}$/.test(code)?code:'UNEXPECTED',...extra}))
}
