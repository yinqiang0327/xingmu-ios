// 同时播放（服务端 /api/pulse 会话）：和 TV 端一套口径。
// 播放开始时报 playing=1，之后每 2 分钟续一次；离开播放页报 playing=0 把播放位让出来。
// 超过套餐的同时播放数时服务端回 code='playing'，这里挡住播放，让用户选「抢占」还是「退出」。
import { useCallback, useEffect, useRef, useState } from 'react'
import { pulse, pulseTakeover } from './account'

export interface PlaySessionState {
  sid: string
  blocked: boolean
  busy: Array<{ name?: string }>
  limit: number
  takeover: () => Promise<boolean>
}

function newSid(): string {
  return 'web-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)
}

export function usePlaySession(active: boolean): PlaySessionState {
  const sid = useRef(newSid())
  const [blocked, setBlocked] = useState(false)
  const [busy, setBusy] = useState<Array<{ name?: string }>>([])
  const [limit, setLimit] = useState(0)

  useEffect(() => {
    if (!active) return
    let dead = false
    const beat = () => {
      pulse(sid.current, true).then(result => {
        if (dead) return
        if (result.code === 'playing') {
          setBlocked(true)
          setBusy(result.busy ?? [])
          setLimit(result.limits?.streams ?? 0)
        } else if (result.code === 'offline') {
          // 网络抖动不弹窗，下次心跳再看
        } else {
          setBlocked(false)
          setBusy([])
          if (result.limits) setLimit(result.limits.streams)
        }
      }).catch(() => { /* 心跳失败不打扰用户 */ })
    }
    beat()
    const timer = setInterval(beat, 2 * 60 * 1000)
    return () => {
      dead = true
      clearInterval(timer)
      pulse(sid.current, false).catch(() => { /* ignore */ })
    }
  }, [active])

  const takeover = useCallback(async () => {
    const done = await pulseTakeover(sid.current)
    if (done) { setBlocked(false); setBusy([]) }
    return done
  }, [])

  return { sid: sid.current, blocked, busy, limit, takeover }
}