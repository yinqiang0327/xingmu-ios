import { useEffect, useMemo, useRef, useState } from 'react'
import { ensureGate, PLAY_GATE_MAX_AGE_MS } from './gate-guard'
import { readLiveCache, refreshLiveList, type LiveGroup } from './live-cache'
import { useNotify } from './state'

type Channel = LiveGroup['channels'][number]
type Group = LiveGroup
interface Programme { title: string; start: number; end: number }

// 央视 17 路：EPG id 与台号对应（9=纪录、14=少儿），和 TV 完全一致
const CCTV_IDS = Array.from({ length: 17 }, (_, index) => {
  const number = index + 1
  if (number === 9) return 'cctvjilu'
  if (number === 14) return 'cctvchild'
  return `cctv${number}`
})
const stationOf = (name: string): string | undefined => {
  const matched = /^CCTV[- ]?(1[0-7]|[1-9])(?![0-9]|\s*(?:[+＋]|plus|K))/i.exec(name.trim())
  if (!matched) return undefined
  return CCTV_IDS[Number(matched[1]) - 1]
}
const hhmm = (seconds: number) => new Date(seconds * 1000).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Shanghai' })
const dayOf = (now = Date.now()) => {
  const beijing = new Date(now + 8 * 3600 * 1000)
  return `${beijing.getUTCFullYear()}${String(beijing.getUTCMonth() + 1).padStart(2, '0')}${String(beijing.getUTCDate()).padStart(2, '0')}`
}

/** 直播页（只桌面端）：左频道 + 右播放器 + 节目单，节目单走央视 EPG，和 TV 同一套 */
export function LivePage() {
  const notify = useNotify()
  const [groups, setGroups] = useState<Group[]>([])
  const [groupAt, setGroupAt] = useState(0)
  const [current, setCurrent] = useState<Channel>()
  const [lineAt, setLineAt] = useState(0)
  const [programmes, setProgrammes] = useState<Programme[]>([])
  const [epgNote, setEpgNote] = useState('')
  const [error, setError] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const video = useRef<HTMLVideoElement>(null)
  const hls = useRef<{ destroy: () => void } | null>(null)
  const epgCache = useRef(new Map<string, { at: number; byStation: Record<string, Programme[]> }>())

  useEffect(() => {
    let dead = false
    const applyList = (raw: Group[]) => {
      const list = raw.filter(group => group.channels?.length)
      if (dead) return
      setGroups(list)
      // 后台刷新时尽量保留用户当前选中的台，找不到再落到第一个
      setCurrent(prev => {
        if (prev && list.some(g => g.channels.some(c => c.name === prev.name))) return prev
        return list[0]?.channels[0]
      })
    }
    // 1) 同步先出本地缓存（启动空闲预取或上次访问留下的），点开直播不闪 loading
    const cached = readLiveCache()
    if (cached?.payload.groups?.length) applyList(cached.payload.groups as Group[])
    // 2) 后台按 liveVer 版本号校验：一致时服务端只回 unchanged，不一致才给新表
    void refreshLiveList().then(result => {
      if (dead) return
      if (!result.ok) {
        // 服务端内容接口兜底：403 交给全局 gate 遮挡；有缓存时静默保留旧表
        if (result.forbidden) {
          void ensureGate({ force: true })
          setError('直播源暂时不可用，正在校验账号…')
        } else if (!cached?.payload.groups?.length) {
          setError('直播源加载失败')
        }
        return
      }
      applyList(result.payload.groups as Group[])
    })
    return () => { dead = true }
  }, [])

  const channelUrl = useMemo(() => {
    if (!current) return ''
    const list = current.urls?.length ? current.urls : [current.url]
    return list[Math.min(lineAt, list.length - 1)] ?? current.url
  }, [current, lineAt])

  // 播放：优先原生 HLS（Safari/WebView），否则 hls.js
  useEffect(() => {
    const element = video.current
    if (!element || !channelUrl) return
    let disposed = false
    setError('')
    void (async () => {
      hls.current?.destroy()
      hls.current = null
      const native = element.canPlayType('application/vnd.apple.mpegurl')
      if (native) { element.src = channelUrl; void element.play().catch(() => {}); return }
      const Hls = (await import('hls.js')).default
      if (disposed) return
      if (!Hls.isSupported()) { setError('这台设备播不了这个直播源'); return }
      const instance = new Hls({ lowLatencyMode: true, enableWorker: true })
      instance.loadSource(channelUrl)
      instance.attachMedia(element)
      instance.on(Hls.Events.MANIFEST_PARSED, () => { void element.play().catch(() => {}) })
      instance.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return
        const list = current?.urls?.length ? current.urls : [current?.url ?? '']
        if (lineAt + 1 < list.length) { setLineAt(lineAt + 1); return }
        setError('这条线路播不了，换个频道或稍后再试')
      })
      hls.current = instance
    })()
    return () => { disposed = true; hls.current?.destroy(); hls.current = null }
  }, [channelUrl, current, lineAt])

  // 节目单：央视走 api.cntv.cn，一次拉 17 路按台分开缓存，15 分钟有效（和 TV 一致）
  useEffect(() => {
    if (!current) return
    const id = stationOf(current.name)
    if (!id) { setProgrammes([]); setEpgNote('这个频道没有节目单'); return }
    const day = dayOf()
    const hit = epgCache.current.get(day)
    if (hit && Date.now() - hit.at < 15 * 60 * 1000) {
      setProgrammes(hit.byStation[id] ?? [])
      setEpgNote('')
      return
    }
    setEpgNote('正在读取…')
    void fetch(`https://api.cntv.cn/epg/getEpgInfoByChannelNew?c=${CCTV_IDS.join(',')}&serviceId=tvcctv&d=${day}`)
      .then(response => response.json())
      .then((json: { data?: Record<string, { list?: Array<{ title?: string; startTime?: number; endTime?: number }> }> }) => {
        const byStation: Record<string, Programme[]> = {}
        Object.entries(json.data ?? {}).forEach(([key, entry]) => {
          byStation[key] = (entry.list ?? [])
            .filter(row => row.title && row.startTime && row.endTime && (row.endTime as number) > (row.startTime as number))
            .map(row => ({ title: row.title as string, start: row.startTime as number, end: row.endTime as number }))
            .sort((a, b) => a.start - b.start)
        })
        epgCache.current.set(day, { at: Date.now(), byStation })
        setProgrammes(byStation[id] ?? [])
        setEpgNote('')
      })
      .catch(() => setEpgNote('节目单读取失败'))
  }, [current])

  const list = programmes
  const now = Math.floor(Date.now() / 1000)

  return <main className="page live">
    <header className="page__head">
      <h1 className="page__title">直播</h1>
      <button type="button" className="btn btn--ghost" onClick={() => setMenuOpen(value => !value)}>{menuOpen ? '收起频道' : '选择频道'}</button>
    </header>
    <div className="live__wrap" data-menu={menuOpen ? 'open' : 'closed'}>
      <aside className="live__rail">
        {groups.map((group, index) => <div key={group.name} className="live__group">
          <button type="button" className="live__group-head" onClick={() => setGroupAt(groupAt === index ? -1 : index)}>
            {group.name}<span>{group.channels.length}</span>
          </button>
          {(groupAt === index || groupAt < 0) && <div className="live__channels">
            {group.channels.map(channel => <button key={`${group.name}-${channel.name}`} type="button"
              className="live__channel" data-active={channel.name === current?.name ? 'true' : 'false'}
              onClick={() => {
                // 直播起播前复核门禁（5 分钟阈值）；非 ok 时全局遮挡接管，不切台。
                void ensureGate({ maxAgeMs: PLAY_GATE_MAX_AGE_MS }).then(result => {
                  if (result.ok) { setCurrent(channel); setLineAt(0) }
                })
              }}>{channel.name}</button>)}
          </div>}
        </div>)}
        {!groups.length && <p className="live__hint">正在读取频道…</p>}
      </aside>
      <section className="live__main">
        <div className="live__stage">
          <video ref={video} controls playsInline className="live__video" />
          {error && <div className="live__overlay"><p>{error}</p>
            <p>点重试重新拉取</p>
            <button type="button" className="btn" onClick={() => { setLineAt(0); setCurrent(previous => previous && { ...previous }) }}>重试</button></div>}
        </div>
        <div className="live__bar">
          <b>{current?.name ?? '选个频道'}</b>
          <span className="live__lines">
            {(current?.urls?.length ?? 0) > 1 && (current?.urls ?? []).map((_, index) =>
              <button key={index} type="button" className="live__line" data-active={index === lineAt ? 'true' : 'false'} onClick={() => setLineAt(index)}>线路{index + 1}</button>)}
          </span>
        </div>
        <div className="live__guide">
          <header><b>节目单</b><span>{epgNote || (list.length ? '央视节目单 · 北京时间' : '')}</span></header>
          <ul>
            {list.map(item => <li key={item.start} data-playing={now >= item.start && now < item.end ? 'true' : 'false'}>
              <time>{hhmm(item.start)}</time>
              <span>{item.title}</span>
            </li>)}
            {!list.length && !epgNote && <li className="live__hint">正在读取节目单…</li>}
          </ul>
        </div>
      </section>
    </div>
  </main>
}
