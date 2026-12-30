// 收藏 / 历史 接服务端：和 TV 端同一张 /api/state（按账号存，换设备也跟着走）。
// 本地仍然先写盘（离线也能用），再在后台推给服务端；对不上就以服务端为准合并。
import { apiBase, savedAccount, savedToken } from './account'
import type { HistoryEntry, UserState } from '../contract/types'

export interface RemoteState {
  favorites: string[]
  history: HistoryEntry[]
  revision: number
  updatedAt: number
}

let revision = 0
let pending: ReturnType<typeof setTimeout> | null = null
let pushing = false
let lastPushed = ''
/** 切账号 / 主动退出时递增：旧作用域排队中的推送与在途回包一律作废，防止 A 的收藏推到 B 的云端。 */
let pushGeneration = 0

export function stateRevision(): number {
  return revision
}

export async function pullState(): Promise<RemoteState | null> {
  const token = savedToken()
  if (!token) return null
  try {
    const response = await fetch(`${apiBase()}/api/state?token=${encodeURIComponent(token)}`)
    const body = await response.json() as { code?: number; state?: { favorites?: string[]; history?: HistoryEntry[]; updatedAt?: number } | null; revision?: number }
    if (!body || body.code !== 0) return null
    revision = Number(body.revision) || 0
    const state = body.state || {}
    return {
      favorites: Array.isArray(state.favorites) ? state.favorites : [],
      history: Array.isArray(state.history) ? state.history : [],
      revision,
      updatedAt: Number(state.updatedAt) || 0,
    }
  } catch {
    return null
  }
}

/** 收藏按并集、历史按「同剧同集取更新的一条」，并把条数裁到上限 */
export function mergeStates(local: Pick<UserState, 'favorites' | 'history'>, remote: RemoteState): Pick<UserState, 'favorites' | 'history'> {
  const favs: string[] = []
  const seen = new Set<string>()
  ;[...local.favorites, ...remote.favorites].forEach(id => {
    if (!id || seen.has(id)) return
    seen.add(id)
    favs.push(id)
  })
  const hist = new Map<string, HistoryEntry>()
  const keyOf = (entry: HistoryEntry) => String(entry.id) + '|' + String(entry.episode)
  ;[...local.history, ...remote.history].forEach(entry => {
    if (!entry || entry.id == null) return
    const key = keyOf(entry)
    const hit = hist.get(key)
    const at = Number(entry.at) || 0
    if (!hit || at > (Number(hit.at) || 0)) hist.set(key, entry)
  })
  const history = Array.from(hist.values()).sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0))
  return { favorites: favs.slice(0, 200), history: history.slice(0, 200) }
}

async function put(state: UserState): Promise<'ok' | 'conflict' | 'fail'> {
  return putOnce(state)
}

async function putOnce(state: Pick<UserState, 'favorites' | 'history'>): Promise<'ok' | 'conflict' | 'fail'> {
  const token = savedToken()
  if (!token) return 'fail'
  try {
    const response = await fetch(`${apiBase()}/api/state`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        token,
        revision,
        state: {
          favorites: state.favorites.slice(0, 200),
          history: state.history.slice(0, 200).map(entry => ({
            id: entry.id,
            episode: entry.episode,
            position: entry.position,
            duration: entry.duration,
            at: entry.at,
          })),
        },
      }),
    })
    if (response.status === 409) {
      const body = await response.json() as { revision?: number }
      revision = Number(body?.revision) || revision
      // 冲突不能只「放弃」：以前这里直接 return，结果要么本地这条永远推不上去，
      // 要么下一次推送拿旧整份覆盖掉别的设备的收藏/历史（实测就是"云存没生效"）。
      // 正确做法：拉服务端 → 并集合并 → 用新 revision 立刻重推一次。
      const remote = await pullState()
      if (!remote) return 'conflict'
      const merged = mergeStates(state, remote)
      return await putOnce(merged)
    }
    const body = await response.json() as { code?: number; revision?: number }
    if (!body || body.code !== 0) return 'fail'
    revision = Number(body.revision) || revision + 1
    return 'ok'
  } catch {
    return 'fail'
  }
}

/** 有变化就排一次推送：2 秒内的多次集合成一次，别每点一下收藏就发一个请求 */
export function schedulePush(state: UserState) {
  const snapshot = JSON.stringify([state.favorites, state.history.map(entry => [entry.id, entry.episode, entry.position, entry.at])])
  if (snapshot === lastPushed) return
  if (pending) clearTimeout(pending)
  const generation = pushGeneration
  // 快照属于调度时的账号作用域；2 秒防抖内若登录/退出切了号，禁止用新 token 把旧账号数据推上去
  const scopeAtSchedule = savedAccount()
  pending = setTimeout(() => {
    pending = null
    if (generation !== pushGeneration) return
    if (savedAccount() !== scopeAtSchedule) return
    if (pushing) return
    pushing = true
    put(state)
      .then(result => {
        if (generation !== pushGeneration) return
        if (result === 'ok') lastPushed = snapshot
        // 冲突说明别的设备更新过，等下一次拉取合并后再推
      })
      .finally(() => { pushing = false })
  }, 2000)
}

export function resetRemoteState() {
  revision = 0
  lastPushed = ''
  pushGeneration += 1
  if (pending) { clearTimeout(pending); pending = null }
}

/** 登录/开机后把服务端那张存单并回本地：收藏取并集、历史取更新的一条，只补缺不删本地。 */
export async function syncFromCloud(): Promise<void> {
  const panda = (window as unknown as { panda?: { user?: { get?: () => Promise<UserState>; dispatch?: (a: unknown) => Promise<unknown> } } }).panda
  if (!panda || !panda.user || !panda.user.get || !panda.user.dispatch) return
  const remote = await pullState()
  if (!remote || !remote.updatedAt) return
  const local = await panda.user.get()
  const merged = mergeStates(local, remote)
  const favs = new Set(local.favorites)
  for (const id of merged.favorites) {
    if (!favs.has(id)) await panda.user.dispatch({ type: 'favorite', id }).catch(() => {})
  }
  const localHist = new Set(local.history.map(entry => String(entry.id) + '|' + String(entry.episode)))
  for (const entry of merged.history) {
    if (!localHist.has(String(entry.id) + '|' + String(entry.episode))) {
      await panda.user.dispatch({ type: 'history:restore', entry }).catch(() => {})
    }
  }
  // 合并结果回推一次，让别的设备也能拿到这台新加的那几条
  await put(merged as UserState).catch(() => 'fail')
}
