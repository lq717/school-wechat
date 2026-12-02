// 只在测试中模拟外部身份服务。生产代码没有本地密码或令牌签发实现。
const {randomBytes} = require('node:crypto')
const {BusinessError}=require('../../dist/.build/cloudfunctions/core/errors')
exports.createAuthProvider = () => {
  const users=new Map(),tokens=new Map(),refreshes=new Map()
  const denied=()=>new BusinessError('UNAUTHENTICATED','平台认证失败')
  function session(uid){
    const accessToken='test-platform.'+randomBytes(40).toString('hex'),refreshToken='test-refresh.'+randomBytes(40).toString('hex')
    tokens.set(accessToken,uid);refreshes.set(refreshToken,uid)
    return {uid,accessToken,refreshToken,expiresIn:7200}
  }
  return {
    async ensureUser(input){
      const existing=users.get(input.uid)
      if(existing&&existing.username!==input.username)throw new Error('uid mismatch')
      if(!existing)users.set(input.uid,{...input})
      return {uid:input.uid}
    },
    async getUser(uid){const row=users.get(uid);if(!row)throw denied();return {uid,username:row.username}},
    async login(username,password){
      const row=[...users.values()].find(x=>x.username===username&&x.password===password)
      if(!row)throw denied()
      return session(row.uid)
    },
    async verify(accessToken){
      const uid=tokens.get(accessToken);if(!uid)throw denied()
      return {uid}
    },
    async refresh(refreshToken){
      const uid=refreshes.get(refreshToken);if(!uid)throw denied()
      refreshes.delete(refreshToken)
      return session(uid)
    },
    async logout(accessToken){
      const uid=tokens.get(accessToken);tokens.delete(accessToken)
      for(const [token,id]of refreshes)if(id===uid)refreshes.delete(token)
    },
    async resetPassword(uid,password){
      const row=users.get(uid);if(!row)throw denied();row.password=password
      for(const [token,id]of tokens)if(id===uid)tokens.delete(token)
      for(const [token,id]of refreshes)if(id===uid)refreshes.delete(token)
    },
  }
}
