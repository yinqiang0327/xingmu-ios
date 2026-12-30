import type { UserState } from '../contract/types'
import { extra } from '../copy.extra'
import type { PandaBridge } from '../shared/api'
import { initialUserState, parseUserState, reduceUser } from '../shared/user-state'
import { storageRead, storageWrite } from './native-bridge'

// 本地收藏/历史按账号分开存：换号只换作用域，不把上一个号的收藏/历史串过来。
// 未登录时沿用老的全局 key，登录后用 user-state@<账号>，同名账号才共用同一份。
const guestKey = 'user-state'
const guestBackupKey = 'user-state-backup'
function scopeKey(name: string, kind: 'state' | 'backup'): string {
  const clean = String(name || '').trim().toLowerCase().slice(0, 40)
  if (!clean) return kind === 'backup' ? guestBackupKey : guestKey
  return kind === 'backup' ? `user-state@${clean}-backup` : `user-state@${clean}`
}

export function mobileUserStore(): PandaBridge['user'] {
  let saved: string | null
  let state: UserState | undefined
  let corrupt: string | undefined
  let archiveId = 0
  let queue: Promise<unknown> = Promise.resolve()
  let scope = ''
  const listeners = new Set<(state: UserState) => void>()

  function run<T>(action: () => Promise<T>): Promise<T> {
    const result = queue.then(action)
    queue = result.catch(() => {})
    return result
  }

  async function load(): Promise<UserState> {
    if (state) return state
    try { saved = await storageRead(scopeKey(scope, 'state')) }
    catch { throw new Error(extra.stateCorrupt) }
    corrupt = undefined
    try { return state = saved === null ? initialUserState() : parseUserState(saved) }
    catch {
      corrupt = saved ?? undefined
      // 存档读不出来就先顶上一份备份（每次写盘前都会留一份），别让用户一开 App 就停在「读取失败」页
      const fromBackup = await backup()
      if (fromBackup) {
        const encoded = JSON.stringify(fromBackup)
        try { await storageWrite(scopeKey(scope, 'state'), encoded) } catch { /* 顶不上也先用着，下次写盘再存 */ }
        saved = encoded
        corrupt = undefined
        return state = fromBackup
      }
      throw new Error(extra.stateCorrupt)
    }
  }

  async function backup(): Promise<UserState | undefined> {
    try {
      const value = await storageRead(scopeKey(scope, 'backup'))
      return value === null ? undefined : parseUserState(value)
    } catch { return undefined }
  }

  async function persist(next: UserState, beforeWrite: (encoded: string) => Promise<void>): Promise<UserState> {
    const encoded = JSON.stringify(next)
    try {
      await beforeWrite(encoded)
      await storageWrite(scopeKey(scope, 'state'), encoded)
    } catch { throw new Error(extra.saveError) }
    saved = encoded
    corrupt = undefined
    state = next
    for (const listener of listeners) {
      try { listener(parseUserState(encoded)) }
      catch (error) { console.error('User state subscriber failed', error) }
    }
    return parseUserState(encoded)
  }

  return {
    get: () => run(async () => {
      await load()
      return saved === null ? initialUserState() : parseUserState(saved)
    }),
    dispatch: action => run(async () => {
      const next = reduceUser(await load(), action)
      return persist(next, encoded => storageWrite(scopeKey(scope, 'backup'), saved ?? encoded))
    }),
    subscribe: listener => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    recovery: () => run(async () => ({ needed: corrupt !== undefined, canRestore: corrupt !== undefined && !!await backup(), canExport: false })),
    recover: restore => run(async () => {
      const original = corrupt
      if (original === undefined) throw new Error(extra.stateCorrupt)
      const next = restore ? await backup() : initialUserState()
      if (!next) throw new Error(extra.stateCorrupt)
      return persist(next, () => storageWrite(`user-state-corrupt-${Date.now()}-${++archiveId}`, original))
    }),
    exportRecovery: async () => ({ status: 'cancelled' }),
    scope: name => run(async () => {
      const next = String(name || '').trim().toLowerCase().slice(0, 40)
      if (next === scope) {
        await load()
        return saved === null ? initialUserState() : parseUserState(saved)
      }
      scope = next
      state = undefined
      saved = null
      corrupt = undefined
      const value = await load()
      for (const listener of listeners) {
        try { listener(value) }
        catch (error) { console.error('User state subscriber failed', error) }
      }
      return value
    }),
  }
}
