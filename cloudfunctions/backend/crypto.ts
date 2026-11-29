import { randomBytes, randomUUID, createHash, createCipheriv, createDecipheriv } from 'node:crypto'
import type { Issuer } from '../core/ports'
export const hash = (value: string) => createHash('sha256').update(value).digest('hex')
export function createCrypto(key: string) {
  if (!/^[a-f0-9]{64}$/i.test(key)) throw new Error('CREDENTIAL_KEY must be 32-byte hex')
  const secret = Buffer.from(key, 'hex')
  function seal(value: string) {
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', secret, iv)
    const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
    return [iv.toString('hex'), cipher.getAuthTag().toString('hex'), body.toString('hex')].join('.')
  }
  function open(value: string): string {
    const [iv, tag, body] = value.split('.')
    const cipher = createDecipheriv('aes-256-gcm', secret, Buffer.from(iv, 'hex'))
    cipher.setAuthTag(Buffer.from(tag, 'hex'))
    return Buffer.concat([cipher.update(Buffer.from(body, 'hex')), cipher.final()]).toString('utf8')
  }
  const issuer: Issuer = {
    id: randomUUID,
    credential() {
      const value = randomBytes(32).toString('hex')
      return { value, hash: hash(value), encrypted: seal(value) }
    },
  }
  return { issuer, seal, open }
}
