import { DurableObject } from 'cloudflare:workers'
import { Buffer } from 'node:buffer'
import { hashPassword } from '../api-shared.mjs'

const windowMs = 15 * 60 * 1000

export class Auth extends DurableObject {
  async admit(scope, maxAttempts) {
    const now = Date.now()
    return this.ctx.storage.transaction(async (transaction) => {
      const previous = await transaction.get(scope)
      const attempt = previous?.until > now ? previous : { count: 0, until: now + windowMs }
      if (attempt.count >= maxAttempts) return false
      await transaction.put(scope, { ...attempt, count: attempt.count + 1 })
      await transaction.setAlarm(now + windowMs)
      return true
    })
  }

  async hash(password, salt) {
    return new Uint8Array(await hashPassword(password, Buffer.from(salt)))
  }

  async alarm() {
    // The alarm is postponed by active logins. An idle rate limiter can be discarded.
    const alarm = await this.ctx.storage.getAlarm()
    if (alarm === null || alarm <= Date.now()) await this.ctx.storage.deleteAll()
  }
}
