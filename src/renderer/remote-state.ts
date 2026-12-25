// 收藏 / 历史 接服务端：和 TV 端同一张 /api/state（按账号存，换设备也跟着走）。
// 本地仍然先写盘（离线也能用），再在后台推给服务端；对不上就以服务端为准合并。
import { apiBase, savedToken } from './account'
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

async function put(state: UserState): Promise<'ok' | 'conflict' | 'fail'> {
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
      return 'conflict'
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
  pending = setTimeout(() => {
    pending = null
    if (pushing) return
    pushing = true
    put(state)
      .then(result => {
        if (result === 'ok') lastPushed = snapshot
        // 冲突说明别的设备更新过，等下一次拉取合并后再推
      })
      .finally(() => { pushing = false })
  }, 2000)
}

export function resetRemoteState() {
  revision = 0
  lastPushed = ''
}