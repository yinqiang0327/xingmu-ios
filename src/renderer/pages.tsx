import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Switch } from '@base-ui/react/switch'
import type { ChannelFilters, ChannelLane, ChannelQuery, ChannelSort, HistoryEntry, HomeFeed, MediaItem, MediaType, Page, RankBoard, Settings } from '../contract/types'
import { DEFAULT_DANMU, QUALITIES, SPEEDS } from '../contract/constants'
import { avatarText, continuing, episodeCountText, episodeRanges, episodeToPlay, groupHistory, playLabel, rangeOf, rankSub, speedLabel, statusText } from '../contract/rules'
import { fmt, t } from '../contract/copy'
import logo from './brand/star-mark.png?url'
import type { Detail, SearchResults } from '../shared/api'
import { extra } from '../copy.extra'
import { boardTypes, type Board } from '../shared/boards'
import { ACCENTS, GRADIENTS, accentValue, applyAccent, DEFAULT_ACCENT } from './theme'
import { apiBase } from './account'
import { cachedHero, heroUrl } from './hero'
import { useSupport } from './support'
import { useFullscreenLayout } from './fullscreen-layout'
import type { IconName } from './icons/names'
import { Cast, ContinueCard, dataAttr, EmptyState, EpisodeCells, EpisodeRangeBar, ErrorState, FavoriteButton, HistoryRemoveButton, Icon, IconButton, MediaCard, MediaImage, MetaRow, PosterBox, SelectMenu, Shelf, SkeletonCard, SkeletonGrid, Spinner, Tabs } from './components'
import { EpisodePicker, EpisodePreview } from './MobileEpisodes'
import { MobilePlayerPicker } from './MobilePlayerPicker'
import { errorText, useCatalogueRevision, useConfirm, useNotify, useRemote, useUser } from './state'
import { back, dismissBackLayer, go, useBackHandler, useRoute } from './router'
import { playbackPreferences } from './playback-preferences'
import { pageMemory, pageMemoryKey } from './page-memory'
import { usePagedLibrary } from './library'
import { isMobilePlatform, useDeviceLayout, type FormFactor } from './device'
import { AboutNotices } from './AboutNotices'

const WatchPlayer = memo(lazy(() => import('./Player')))

/** How long a detail page is looked at before its episode is prepared. */
const DWELL_MS = 1200

export const mediaTypes: MediaType[] = ['tv', 'movie', 'variety', 'anime', 'doc']

/**
 * 首页主推的大图。
 * 数据里带的横版剧照是豆瓣给的，最大只有 600×337，PC 满屏 banner（1440 以上）铺上去一定糊；
 * 自家服务端有 TMDB 官方横向剧照，裁好 1920×1080 放着，按「片名 + 年份」要一张就换掉。
 * 服务端没这张（没配 key / 查不到）就继续用豆瓣那张，不会让 banner 空着。
 */
function HeroImage({ item, compact = false }: { item: MediaItem; compact?: boolean }) {
  const fallback = item.backdrop ?? item.poster
  // 手机/iOS 只用数据自带的那张横版剧照（600×337），不去要 1920×1080 的 TMDB 大图：
  // iOS 26 给 WebContent 的内存上限很低，几张 1920 图解码出来就上 GB，轮播一换就整进程被回收。
  const [src, setSrc] = useState(() => (compact ? fallback : cachedHero(item.title, item.year)) || fallback)
  useEffect(() => {
    if (compact) return
    if (cachedHero(item.title, item.year)) return
    let alive = true
    void heroUrl(item.title, item.year).then(url => { if (alive && url) setSrc(url) })
    return () => { alive = false }
  }, [item.title, item.year, compact])
  return <MediaImage src={src} className="hero__img" eager ambient={!compact && !item.backdrop} />
}

function Hero({ items, phone = false, sideBoard }: { items: MediaItem[]; phone?: boolean; sideBoard?: RankBoard }) {
  const [selectedId, setSelectedId] = useState<string>()
  const [paused, setPaused] = useState(false)
  const touchStart = useRef<{ x: number; y: number } | null>(null)
  const index = Math.max(0, items.findIndex(entry => entry.id === selectedId))
  const item = items[index]
  if (!item) return null
  if (phone) {
    const step = (delta: number) => {
      if (items.length < 2) return
      setSelectedId(items[(index + delta + items.length) % items.length].id)
    }
    const release = (hero: HTMLElement) => {
      delete hero.dataset.paused
      hero.style.removeProperty('transform')
      touchStart.current = null
    }
    const carousel = <section className="m-hero" data-paged={dataAttr(items.length > 1)}
      onTouchStart={event => {
        const touch = event.touches[0]
        touchStart.current = event.touches.length === 1 && touch ? { x: touch.clientX, y: touch.clientY } : null
        // Pausing the progress bar shouldn't render the carousel on every touch.
        event.currentTarget.dataset.paused = ''
      }}
      onTouchMove={event => {
        const start = touchStart.current
        const touch = event.touches[0]
        if (!start || !touch || items.length < 2) return
        const dx = touch.clientX - start.x
        if (Math.abs(dx) <= Math.abs(touch.clientY - start.y)) return
        // Only move the card layer. Vertical swipes stay with the native scroller.
        const offset = Math.max(-14, Math.min(14, dx * 0.14))
        event.currentTarget.style.transform = `translateX(${offset}px)`
      }}
      onTouchCancel={event => release(event.currentTarget)}
      onTouchEnd={event => {
        const start = touchStart.current
        release(event.currentTarget)
        const end = event.changedTouches[0]
        if (!start || !end) return
        const dx = end.clientX - start.x
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(end.clientY - start.y)) step(dx < 0 ? 1 : -1)
      }}>
      <a className="m-hero__card" href={`#/detail/${item.id}`} aria-label={item.title}>
        {items.map((entry, i) => <div className="hero__slide" key={entry.id} data-active={dataAttr(index === i)}><HeroImage item={entry} compact /></div>)}
        <div className="m-hero__shade" />
        <div className="m-hero__caption" key={item.id}>
          <div className="m-hero__title">{item.title}</div>
          <div className="m-hero__sub">
            <MetaRow item={item} className="m-hero__meta" max={2} />
            {item.tagline && <span className="m-hero__tag">{item.tagline}</span>}
          </div>
        </div>
        <span className="m-hero__play" aria-hidden="true"><Icon name="play" /></span>
      </a>
      {items.length > 1 && <div className="m-hero__dots" role="group" aria-label={t.nav.home}>
        {items.map((entry, i) => <button key={entry.id} type="button" className="m-hero__dot" aria-label={entry.title} aria-current={index === i || undefined} data-active={dataAttr(index === i)} onClick={() => setSelectedId(entry.id)}>
          <i className="hero__timer" onAnimationEnd={event => { if (index === i && !touchStart.current && event.animationName === 'mobile-hero-timer') step(1) }} />
        </button>)}
      </div>}
    </section>
    if (!sideBoard) return carousel
    return <div className="m-hero-layout">
      {carousel}
      <aside className="m-hero-side">
        <header className="m-hero-side__head">
          <span>{sideBoard.title}</span>
          {sideBoard.more && <a className="text-btn" href={`#${sideBoard.more}`}>{t.action.more}<Icon name="chevron-right" size="sm" /></a>}
        </header>
        <ol className="m-hero-side__list">
          {sideBoard.items.slice(0, 5).map((entry, i) => <li key={entry.id}>
            <a className="m-hero-side__item" href={`#/detail/${entry.id}`}>
              <span className="m-hero-side__num" data-top={i < 3 ? i + 1 : undefined}>{i + 1}</span>
              <PosterBox item={entry} className="m-hero-side__poster" fallback={false} />
              <span className="m-hero-side__text">
                <span className="m-hero-side__title" title={entry.title}>{entry.title}</span>
                {rankSub(entry) && <span className="m-hero-side__sub" title={rankSub(entry) ?? undefined}>{rankSub(entry)}</span>}
              </span>
              {Boolean(entry.score) && <span className="m-hero-side__score">{entry.score!.toFixed(1)}</span>}
            </a>
          </li>)}
        </ol>
      </aside>
    </div>
  }
  return <section className="hero" data-paused={dataAttr(paused)}>
    {items.map((entry, i) => <div className="hero__slide" key={entry.id} data-active={dataAttr(index === i)}><HeroImage item={entry} compact /></div>)}
    <div className="hero__shade" />
    <div className="hero__body" key={item.id}>
      {item.kicker && <div className="hero__kicker">{item.kicker}</div>}<h1 className="hero__title" title={item.title}>{item.title}</h1><MetaRow item={item} className="hero__meta" />
      {(item.tagline || item.synopsis) && <p className="hero__tagline">{item.tagline || item.synopsis}</p>}
      <div className="hero__actions"><a className="btn btn--primary btn--lg" href={`#/play/${item.id}`}><Icon name="play" />{t.action.play}</a><a className="btn btn--glass btn--lg" href={`#/detail/${item.id}`}>{t.action.detail}</a></div>
    </div>
    {items.length > 1 && <div className="hero__pager"><button type="button" className="icon-btn hero__autoplay" aria-label={paused ? extra.carouselPlay : extra.carouselPause} onClick={() => setPaused(value => !value)}><Icon name={paused ? 'play' : 'pause'} /></button>{items.map((entry, i) => <button className="hero__thumb" key={entry.id} aria-label={entry.title} aria-current={index === i || undefined} data-active={dataAttr(index === i)} onClick={() => setSelectedId(entry.id)}>
      <MediaImage src={entry.backdrop ?? entry.poster} eager fallback={<span className="hero__thumb-fallback">{entry.title}</span>} /><i className="hero__timer" onAnimationEnd={event => { if (index === i && !paused && event.animationName === 'hero-timer') setSelectedId(items[(i + 1) % items.length].id) }} />
    </button>)}</div>}
  </section>
}

function PhoneRankBoards({ boards }: { boards: Array<{ title: string; more?: string; items: MediaItem[] }> }) {
  const [selected, setSelected] = useState(boards[0]?.title ?? '')
  const active = boards.find(b => b.title === selected) ?? boards[0]
  if (!active) return null
  return <section className="section m-rank">
    <div className="m-rank__card">
      <header className="m-rank__head">
        <div className="m-rank__tabs" role="tablist">
          {boards.map(board => <button key={board.title} type="button" role="tab" className="m-rank__tab" aria-selected={board.title === active.title} data-active={dataAttr(board.title === active.title)} onClick={() => setSelected(board.title)}>{board.title}</button>)}
        </div>
        {active.more && <a className="text-btn m-rank__more" href={`#${active.more}`}>{t.action.more}<Icon name="chevron-right" size="sm" /></a>}
      </header>
      <ol className="rank__list fade-in" key={active.title}>
        {active.items.map((item, i) => <li key={item.id}>
          <a className="rank__item" href={`#/detail/${item.id}`}>
            <span className="rank__num" data-top={i < 3 ? i + 1 : undefined}>{i + 1}</span>
            <PosterBox item={item} className="rank__thumb" fallback={false} />
            <span className="rank__text">
              <span className="rank__name" title={item.title}>{item.title}</span>
              {rankSub(item) && <span className="rank__sub" title={rankSub(item) ?? undefined}>{rankSub(item)}</span>}
            </span>
            {Boolean(item.score) && <span className="rank__score">{item.score!.toFixed(1)}</span>}
          </a>
        </li>)}
      </ol>
    </div>
  </section>
}

function ContinueShelf({ history }: { history: HistoryEntry[] }) {
  const entries = continuing(history).slice(0, 14)
  const ids = entries.map(entry => entry.id).join(',')
  const result = useRemote(() => entries.length ? window.panda.data.byIds(entries.map(entry => entry.id)) : Promise.resolve([] as MediaItem[]), [ids])
  if (!history.length) return null
  if (result.error) return <section className="section"><ErrorState error={result.error} retry={result.reload} /></section>
  if (result.loading) return <Shelf title={t.home.continue} wide more="/me/history">{Array.from({ length: 5 }, (_, i) => <SkeletonCard key={i} wide />)}</Shelf>
  const byId = new Map(result.data?.map(item => [item.id, item]))
  const visible = entries.filter(entry => byId.has(entry.id))
  if (!visible.length) return null
  return <Shelf title={t.home.continue} wide more="/me/history">{visible.map(entry => <ContinueCard item={byId.get(entry.id)!} history={entry} key={entry.id} />)}</Shelf>
}

export const HomePage = memo(function HomePage() {
  const result = useRemote(() => window.panda.data.home(), [])
  const formFactor = useDeviceLayout(window.panda?.app.platform ?? 'win32')
  const isPhone = formFactor === 'phone'
  const mobile = formFactor !== 'desktop'
  // Only reserve a board for the carousel while the sidebar is visible.
  const [showSidebar, setShowSidebar] = useState(false)
  useLayoutEffect(() => {
    // Legacy WebViews use a single-column hero in the mobile fallback stylesheet.
    if (formFactor !== 'tablet' || !CSS.supports('padding', 'max(1px, 2px)')) return
    const wide = window.matchMedia('(min-width: 901px) and (orientation: landscape)')
    const update = () => setShowSidebar(wide.matches)
    update()
    wide.addEventListener('change', update)
    return () => wide.removeEventListener('change', update)
  }, [formFactor])
  // `home()` answers with what it has: the feed of the last read, or the top of a first read.
  // The feed read behind it, and the shelves that follow, arrive here.
  const [newer, setNewer] = useState<HomeFeed>()
  useEffect(() => window.panda.data.onHome(setNewer), [])
  const { state } = useUser()
  // The featured titles keep their place (and the slide being shown) while shelves arrive below.
  const feed = newer ?? result.data
  const hero = feed?.hero ?? []
  if (result.error) return <main className="page"><ErrorState error={result.error} retry={result.reload} /></main>
  if (!result.data) return <main className={`page${mobile ? '' : ' page--bleed'}`} aria-busy="true"><div className={mobile ? 'm-hero skel' : 'hero skel'} /><section className="section"><SkeletonGrid count={isPhone ? 6 : 7} /></section></main>
  const data = newer ?? result.data
  const hasShelf = data.shelves.some(shelf => shelf.kind !== 'continue' || continuing(state.history).length > 0)
  if (!data.hero.length && !hasShelf) return <main className="page"><EmptyState text={t.channel.empty} /></main>
  const heroIds = new Set(hero.map(entry => entry.id))
  const sideBoard: RankBoard | undefined = formFactor === 'tablet' && showSidebar && hero.length > 0
    ? (() => {
      const rank = data.shelves.find(shelf => shelf.kind === 'rank')
      if (rank?.kind === 'rank') {
        const board = rank.boards.find(entry => entry.items.every(item => !heroIds.has(item.id))) ?? rank.boards[0]
        if (board) return board
      }
      const card = data.shelves.find(shelf => shelf.kind === 'poster' || shelf.kind === 'wide')
      if (card && 'items' in card) return { title: card.title, more: card.more, items: card.items.slice(0, 5) }
      return undefined
    })()
    : undefined
  return <main className={`page${!mobile && data.hero.length ? ' page--bleed' : ''}`}>
    <Hero items={hero} phone={mobile} sideBoard={sideBoard} />
    {data.shelves.map(shelf => {
      if (shelf.kind === 'continue') return <ContinueShelf key={shelf.id} history={continuing(state.history)} />
      if (shelf.kind === 'rank') {
        // 手机/平板首页不放榜单（榜单只在底栏那个 tab）；PC 首页保留榜单模块
        if (formFactor !== 'desktop') return null
        const boards = shelf.boards.filter(board => board !== sideBoard)
        return boards.length > 0 ? <section className="section rank" key={shelf.id}>{boards.map(board => <div className="rank__col" key={board.title}><h2 className="rank__title">{board.title}</h2><ol className="rank__list">{board.items.map((item, i) => <li key={item.id}><a className="rank__item" href={`#/detail/${item.id}`}><span className="rank__num">{i + 1}</span><PosterBox item={item} className="rank__thumb" fallback={false} /><span className="rank__text"><span className="rank__name" title={item.title}>{item.title}</span>{rankSub(item) && <span className="rank__sub" title={rankSub(item) ?? undefined}>{rankSub(item)}</span>}</span>{Boolean(item.score) && <span className="rank__score">{item.score!.toFixed(1)}</span>}</a></li>)}</ol></div>)}</section> : null
      }
      if (mobile && shelf.items.length > 0) {
        const wide = shelf.kind === 'wide'
        const items = shelf.items.slice(0, isPhone ? (wide ? 4 : 6) : (wide ? 6 : 12))
        return <section className="section" key={shelf.id}>
          <header className="section__head"><h2 className="section__title">{shelf.title}</h2>{shelf.more && <a className="text-btn" href={`#${shelf.more}`}>{t.action.more}<Icon name="chevron-right" /></a>}</header>
          <div className={`grid grid--${wide ? 'wide' : 'poster'}`}>{items.map(item => <MediaCard item={item} wide={wide} key={item.id} />)}</div>
        </section>
      }
      return shelf.items.length > 0 && <Shelf key={shelf.id} title={shelf.title} more={shelf.more} wide={shelf.kind === 'wide'}>{shelf.items.map(item => <MediaCard item={item} wide={shelf.kind === 'wide'} key={item.id} />)}</Shelf>
    })}
  </main>
})

function FilterRow({ name, values, selected, onChange, formFactor }: {
  name: 'genre' | 'region' | 'year'; values: string[]; selected?: string; onChange: (value: string) => void; formFactor: FormFactor
}) {
  const [expanded, setExpanded] = useState(false)
  const chips = useRef<HTMLDivElement>(null)
  const tablet = formFactor === 'tablet'
  const limit = name === 'region' ? 9 : 12
  const shown = formFactor === 'desktop' && !expanded ? values.slice(0, limit) : values
  const visible = selected && !shown.includes(selected) ? [...shown, selected] : shown
  useLayoutEffect(() => {
    const row = chips.current
    if (!tablet || !row) return
    const reveal = () => {
      // Use whole columns in both layouts, including after a split-view resize.
      if (!row.clientWidth) return
      const columns = Math.max(1, Math.floor(row.clientWidth / 78))
      row.style.setProperty('--filter-columns', String(columns))
      const active = row.querySelector<HTMLElement>('[aria-pressed="true"]')
      if (!active) return
      if (expanded) {
        row.scrollTop = active.offsetTop - (row.clientHeight - active.offsetHeight) / 2
      } else if (active.offsetLeft < row.scrollLeft || active.offsetLeft + active.offsetWidth > row.scrollLeft + row.clientWidth) {
        row.scrollLeft = active.offsetLeft - (row.clientWidth - active.offsetWidth) / 2
      }
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(row)
    return () => observer.disconnect()
  }, [tablet, selected, expanded])
  const expandLabel = expanded ? t.action.collapse : t.action.expand
  const expand = (tablet || (formFactor === 'desktop' && values.length > limit)) && <button type="button" className="text-btn filters__expand"
    aria-expanded={expanded} aria-label={`${t.channel[name]} ${expandLabel}`} onClick={() => setExpanded(value => !value)}>
    {expandLabel}<Icon name={expanded && !tablet ? 'chevron-up' : 'chevron-down'} size="sm" />
  </button>
  return <div className="filters__row" role="group" aria-label={t.channel[name]} data-expanded={dataAttr(expanded)}>
    <span className="filters__label">{t.channel[name]}</span>
    <div className="filters__chips" ref={chips}>
      {['', ...visible].map(value => <button className="chip" key={value} data-wide={dataAttr(tablet && value.length > 5)} aria-pressed={(selected || '') === value} onClick={() => {
        if (tablet) setExpanded(false)
        onChange(value)
      }}>{value || t.channel.all}</button>)}
      {!tablet && expand}
    </div>
    {tablet && expand}
  </div>
}

const channelSorts = [
  { value: 'hot', label: t.channel.sortHot }, { value: 'new', label: t.channel.sortNew }, { value: 'score', label: t.channel.sortScore },
] as const

function FilterRows({ filters, query, onChange, formFactor }: {
  filters: ChannelFilters; query: ChannelQuery; onChange: (patch: Partial<ChannelQuery>) => void; formFactor: FormFactor
}) {
  const [collapsed, setCollapsed] = useState(false)
  const tablet = formFactor === 'tablet'
  const hasFilters = Boolean(query.genre || query.region || query.year)
  const rows = <div className="filters">
    {formFactor === 'phone' && <div className="filters__row filters__row--sort" role="group" aria-label={t.channel.sortHot}>
      <div className="filters__chips">
        {channelSorts.map(({ value, label }) => (
          <button key={value} className="chip" aria-pressed={query.sort === value} onClick={() => onChange({ sort: value })}>{label}</button>
        ))}
      </div>
    </div>}
    <FilterRow name="genre" values={filters.genres} selected={query.genre} onChange={genre => onChange({ genre })} formFactor={formFactor} />
    {filters.regions.length > 1 && <FilterRow name="region" values={filters.regions} selected={query.region} onChange={region => onChange({ region })} formFactor={formFactor} />}
    <FilterRow name="year" values={filters.years} selected={query.year} onChange={year => onChange({ year })} formFactor={formFactor} />
  </div>
  if (!tablet) return rows
  return <>
    <div className="filters__panel" data-collapsed={dataAttr(collapsed)} inert={collapsed} aria-hidden={collapsed}>
      <div>{rows}</div>
    </div>
    <div className="filters__toolbar">
      <Tabs variant="plain" value={query.sort} items={channelSorts} onChange={value => onChange({ sort: value as ChannelSort })} />
      {hasFilters && <button type="button" className="text-btn" onClick={() => onChange({ genre: undefined, region: undefined, year: undefined })}>{t.action.clearFilters}</button>}
      <button type="button" className="text-btn filters__toggle" aria-expanded={!collapsed} onClick={() => setCollapsed(value => !value)}>
        <Icon name="filter" size="sm" />{collapsed ? extra.showFilters : extra.hideFilters}
      </button>
    </div>
  </>
}

/** A poster grid that asks for its next page as the end of the list comes into view. */
function PagedGrid({ load, cacheKey, empty }: { load: (cursor?: string) => Promise<Page<MediaItem>>; cacheKey: string; empty?: ReactNode }) {
  const [pages, setPages] = useState<Page<MediaItem>[]>(() => pageMemory.get(cacheKey)?.pages ?? [])
  const [loading, setLoading] = useState(() => !pageMemory.get(cacheKey)?.pages)
  const [error, setError] = useState<unknown>(null)
  const [revision, setRevision] = useState(0)
  const [moreLoading, setMoreLoading] = useState(false)
  const [moreError, setMoreError] = useState<unknown>(null)
  const sentinel = useRef<HTMLDivElement>(null)
  const epoch = useRef(0)
  const busy = useRef(false)
  useEffect(() => {
    const at = ++epoch.current
    busy.current = false
    if (revision === 0 && pageMemory.get(cacheKey)?.pages) return () => { epoch.current++ }
    setLoading(true); setError(null)
    void load().then(first => {
      if (at !== epoch.current) return
      const nextPages = [first]
      pageMemory.savePages(cacheKey, nextPages); setPages(nextPages)
    }, problem => { if (at === epoch.current) setError(problem) }).finally(() => { if (at === epoch.current) setLoading(false) })
    return () => { epoch.current++ }
  }, [load, cacheKey, revision])
  const next = pages[pages.length - 1]?.next
  const loadMore = useCallback(async () => {
    if (!next || busy.current || loading) return
    const at = epoch.current
    busy.current = true; setMoreLoading(true); setMoreError(null)
    try {
      const page = await load(next)
      if (at === epoch.current) setPages(previous => {
        const nextPages = [...previous, page]
        pageMemory.savePages(cacheKey, nextPages)
        return nextPages
      })
    } catch (error) { if (at === epoch.current) setMoreError(error) }
    finally { if (at === epoch.current) { busy.current = false; setMoreLoading(false) } }
  }, [next, load, loading, cacheKey])
  useEffect(() => {
    if (!next || moreError || moreLoading || !sentinel.current) return
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting ?? entry.intersectionRatio > 0)) void loadMore() }, { rootMargin: '300px' })
    observer.observe(sentinel.current)
    return () => observer.disconnect()
  }, [next, moreError, moreLoading, loadMore])
  if (loading) return <SkeletonGrid />
  if (error) return <ErrorState error={error} retry={() => { pageMemory.reset(cacheKey); setRevision(value => value + 1) }} />
  const seen = new Set<string>()
  const items = pages.flatMap(page => page.items).filter(item => { if (seen.has(item.id)) return false; seen.add(item.id); return true })
  if (!items.length && !next) return <EmptyState text={t.channel.empty}>{empty}</EmptyState>
  return <div className="fade-in"><div className="grid grid--poster">{items.map(item => <MediaCard item={item} key={item.id} />)}</div>
    {moreError ? <ErrorState error={moreError} retry={() => void loadMore()} /> : next ? <div ref={sentinel}><Spinner /></div> : <p className="list-end">{t.channel.end}</p>}
  </div>
}

/** 跨板块去重：同一部片只能落在「先打开的那个板块」里。
 * 电影板块的类目里有「动漫电影」、动漫板块也会拿到同一部片，以前两边都出，
 * 用户就会在动漫里看到明明属于电影区的片、在电影里看到动画片。按 id 认领，先到先得。 */
const boardOwner = new Map<string, string>()
let boardEpoch = ''
export function setBoardEpoch(value: string) {
  if (value === boardEpoch) return
  boardEpoch = value
  boardOwner.clear()
}
async function withBoardClaim(boardKey: string, page: Page<MediaItem>): Promise<Page<MediaItem>> {
  return { ...page, items: claimBoardItems(boardKey, page.items) }
}
function claimBoardItems(boardKey: string, items: MediaItem[]): MediaItem[] {
  if (!boardKey) return items
  return items.filter(item => {
    const owner = boardOwner.get(item.id)
    if (owner && owner !== boardKey) return false
    boardOwner.set(item.id, boardKey)
    return true
  })
}

/** 多类型板块（动漫=anime+movie、微短剧=不过滤）照 TV 的做法：各类各取一页，交错合并去重 */
async function mergeChannel(types: MediaType[], query: ChannelQuery): Promise<Page<MediaItem>> {
  const pages = await Promise.allSettled(types.map(entry => window.panda.data.channel(entry, query)))
  const buckets = pages.map(page => (page.status === 'fulfilled' ? page.value.items : []))
  const out: MediaItem[] = []
  const seen = new Set<string>()
  const longest = buckets.reduce((max, bucket) => Math.max(max, bucket.length), 0)
  outer: for (let index = 0; index < longest; index++) for (const bucket of buckets) {
    const item = bucket[index]
    if (!item || seen.has(item.id)) continue
    seen.add(item.id)
    out.push(item)
    if (out.length >= 60) break outer
  }
  if (!out.length && pages.every(page => page.status === 'rejected')) {
    const first = pages.find(page => page.status === 'rejected') as PromiseRejectedResult | undefined
    throw first?.reason ?? new Error('板块加载失败')
  }
  return { items: out, next: null }
}

function ChannelResults({ type, types, lanes, query, cacheKey }: { type: MediaType; types?: MediaType[]; lanes?: ChannelLane[]; query: ChannelQuery; cacheKey: string }) {
  const queryKey = JSON.stringify(query)
  const lanesKey = lanes && lanes.length ? JSON.stringify(lanes) : ''
  const mixKey = !lanesKey && types && types.length > 1 ? types.join(',') : ''
  // 换筛选条件就重新认领；同一套筛选下跨板块共享一份认领表，保证一部片只出现在一个板块
  setBoardEpoch(queryKey)
  const load = useCallback(async (cursor?: string) => {
    // 板块在后台配了 lanes：和 TV 一样按 lane 取数，不再按类型混排（少儿/微短剧就是这么乱的）
    if (lanesKey) return withBoardClaim(type, await window.panda.data.channel(type, { ...query, lanes }, cursor))
    if (mixKey) return cursor ? Promise.resolve({ items: [], next: null }) : mergeChannel(mixKey.split(',') as MediaType[], query)
    return withBoardClaim(type, await window.panda.data.channel(type, query, cursor))
  }, [type, queryKey, mixKey, lanesKey])
  return <PagedGrid key={cacheKey} cacheKey={cacheKey} load={load} empty={<button className="btn" onClick={() => go(`/channel/${type}`, { replace: true })}>{t.action.clearFilters}</button>} />
}

function readChannelQuery(params: URLSearchParams, fallback?: ChannelQuery): ChannelQuery {
  // 链接里明确带了条件就用链接；没带就用上次记住的条件（和 TV 的「记住筛选」对齐）
  const explicit = params.has('sort') || params.has('genre') || params.has('region') || params.has('year')
  if (!explicit && fallback) return fallback
  const sort = params.get('sort')
  return {
    sort: sort === 'new' || sort === 'score' ? sort : 'hot',
    genre: params.get('genre') || undefined,
    region: params.get('region') || undefined,
    year: params.get('year') || undefined,
  }
}

/** 上次在这个板块用过的筛选：重启 App 回来还是同一套条件。 */
function readStoredChannelQuery(key: string): ChannelQuery | undefined {
  try {
    const value = JSON.parse(window.localStorage.getItem(key) ?? 'null') as Partial<ChannelQuery> | null
    if (!value || typeof value !== 'object') return undefined
    return {
      sort: value.sort === 'new' || value.sort === 'score' ? value.sort : 'hot',
      genre: typeof value.genre === 'string' ? value.genre : undefined,
      region: typeof value.region === 'string' ? value.region : undefined,
      year: typeof value.year === 'string' ? value.year : undefined,
    }
  } catch { return undefined }
}

function saveStoredChannelQuery(key: string, query: ChannelQuery) {
  try { window.localStorage.setItem(key, JSON.stringify(query)) } catch { /* 隐私模式写不进去，不影响本次使用 */ }
}

function channelQuerySearch(query: ChannelQuery) {
  return new URLSearchParams(Object.entries(query).filter(([key, value]) => Boolean(value) && !(key === 'sort' && value === 'hot')) as [string, string][]).toString()
}

export function ChannelPage({ type, board, params }: { type: MediaType; board?: Board; params: URLSearchParams }) {
  // 筛选题材跟板块走：后台配了 genres 白名单就只显示这些，没配就用该类型的默认题材表
  const types = boardTypes(board)
  const view = useRemote(() => window.panda.data.filters(type), [type])
  const result = board?.genres?.length
    ? { ...view, data: view.data ? { ...view.data, genres: board.genres.filter(name => view.data!.genres.includes(name)) } : view.data }
    : view
  const formFactor = useDeviceLayout(window.panda?.app.platform ?? 'win32')
  const paramsKey = params.toString()
  const filterStoreKey = `xingmu.channelFilters.${board?.key ?? type}`
  const [query, setQuery] = useState<ChannelQuery>(() => readChannelQuery(params, readStoredChannelQuery(filterStoreKey)))
  useEffect(() => {
    setQuery(readChannelQuery(new URLSearchParams(paramsKey), readStoredChannelQuery(filterStoreKey)))
  }, [paramsKey, type, filterStoreKey])
  const change = (patch: Partial<ChannelQuery>) => {
    const next = { ...query, ...patch }
    setQuery(next)
    saveStoredChannelQuery(filterStoreKey, next)
    const search = channelQuerySearch(next)
    go(`/channel/${type}${search ? `?${search}` : ''}`, { replace: true })
  }
  const cacheKey = pageMemoryKey(`/channel/${board?.key ?? type}`, new URLSearchParams(channelQuerySearch(query)))
  const title = board?.name ?? t.nav[type]
  return <main className="page">
    {formFactor !== 'desktop' ? <h1 className="sr-only">{title}</h1> : <header className="page__head">
      <h1 className="page__title">{title}</h1>
      <div className="page__tools"><Tabs variant="plain" value={query.sort} items={channelSorts} onChange={value => change({ sort: value as ChannelSort })} /></div>
    </header>}
    {result.error ? <ErrorState error={result.error} retry={result.reload} /> : result.data ? <><FilterRows filters={result.data} query={query} onChange={change} formFactor={formFactor} /><ChannelResults type={type} types={types} lanes={board?.lanes} query={query} cacheKey={cacheKey} /></> : <SkeletonGrid />}
  </main>
}

function Synopsis({ text, mobileItem }: { text: string; mobileItem?: Detail }) {
  const ref = useRef<HTMLParagraphElement>(null)
  const summary = useRef<HTMLDivElement>(null)
  const previousHeight = useRef<number | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [overflow, setOverflow] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const check = () => { if (!expanded) setOverflow(el.scrollHeight > el.clientHeight + 2) }
    const observer = new ResizeObserver(check)
    observer.observe(el)
    void document.fonts.ready.then(check)
    check()
    return () => observer.disconnect()
  }, [text, expanded])
  const paragraph = <p className="detail__synopsis" ref={ref} data-clamped={dataAttr(!expanded)}>{text}</p>
  useLayoutEffect(() => {
    const element = summary.current
    const from = previousHeight.current
    previousHeight.current = null
    if (!element || from === null || !element.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const to = element.getBoundingClientRect().height
    if (Math.abs(to - from) < 1) return
    const style = getComputedStyle(element)
    const animation = element.animate([{ height: from + 'px' }, { height: to + 'px' }], {
      duration: parseFloat(style.getPropertyValue('--dur-3')),
      easing: style.getPropertyValue('--ease-out').trim(),
    })
    return () => animation.cancel()
  }, [expanded, text])
  const toggle = () => {
    previousHeight.current = summary.current?.getBoundingClientRect().height ?? null
    setExpanded(value => !value)
  }
  if (!mobileItem) return <>{paragraph}{overflow && <button className="text-btn detail__more" onClick={toggle}>{expanded ? t.action.collapse : t.action.expand}</button>}</>
  const { directors, cast } = mobileItem
  const hasCredits = Boolean(directors?.length || cast?.length)
  if (!hasCredits && !text) return null
  return <div className="watch-summary" ref={summary}>
    <div className="watch-summary__intro">
      {text ? paragraph : <span>{t.detail.cast}</span>}
      {(overflow || hasCredits) && <button type="button" className="watch-summary__toggle" aria-expanded={expanded} onClick={toggle}
        aria-label={`${expanded ? t.action.collapse : t.action.expand}${text ? extra.synopsis : t.detail.cast}`}><Icon name="chevron-down" size="sm" /></button>}
    </div>
    {expanded && hasCredits && <dl className="credits fade-in">
      {directors?.length ? <div><dt>{t.detail.director}</dt><dd>{directors.join('、')}</dd></div> : null}
      {cast?.length ? <div><dt>{t.detail.starring}</dt><dd>{cast.map(person => person.name).join('、')}</dd></div> : null}
    </dl>}
  </div>
}

function EpisodeSection({ item, current }: { item: MediaItem; current?: number }) {
  const ranges = episodeRanges(item.episodes ?? 0, item.episodeNumbers)
  const initial = rangeOf(ranges, current)
  const [selected, setSelected] = useState<number>()
  useEffect(() => { setSelected(undefined) }, [item.id, current])
  const range = ranges.find(value => value.from === selected) ?? initial
  if (!range) return null
  return <section className="section">
    <header className="section__head">
      <div className="section__title-row">
        <h2 className="section__title">{t.detail.episodes}</h2>
        <span className="watch-eps__count">{episodeCountText(item)}</span>
      </div>
      <EpisodeRangeBar ranges={ranges} activeFrom={range.from} onSelect={setSelected} />
    </header>
    <div className="section__body">
      <div className={`${item.episodeTitles?.length ? 'eplist eplist--cols' : 'eps'} fade-in`} key={range.from}>
        <EpisodeCells item={item} current={current} from={range.from} to={range.to} />
      </div>
    </div>
  </section>
}

export function MobileWatchPage({ id, initialEpisode, initialKey, startFullscreen }: { id: string; initialEpisode: number; initialKey?: string; startFullscreen: boolean }) {
  const [fullscreen, setFullscreen] = useState(startFullscreen)
  const fullscreenView = useFullscreenLayout(fullscreen)
  const [episodesOpen, setEpisodesOpen] = useState(false)
  const episodesButton = useRef<HTMLButtonElement>(null)
  const formFactor = useDeviceLayout(window.panda.app.platform)
  const [selected, setSelected] = useState<{ episode: number; key?: string; manual?: boolean }>(() => ({ episode: initialEpisode, key: initialKey }))
  const [currentEpisode, setCurrentEpisode] = useState<number | undefined>(initialEpisode || undefined)
  const result = useRemote(() => window.panda.data.subject(id), [id])
  const enriched = useRemote(() => window.panda.data.detail(id), [id])
  const related = useRemote(() => window.panda.data.related(id), [id])
  const catalogueRevision = useCatalogueRevision(id)
  const availability = useRemote(() => window.panda.data.availability(id), [id, catalogueRevision], true)
  const { state } = useUser()
  const notify = useNotify()
  const history = state.history.find(entry => entry.id === id)
  const exitFullscreen = useCallback(() => {
    void window.panda.window.fullscreen(false).catch(error => notify(errorText(error)))
  }, [notify])

  useEffect(() => {
    const unsubscribe = window.panda.window.subscribe(value => setFullscreen(value.fullscreen))
    if (startFullscreen) {
      void window.panda.window.fullscreen(true).catch(error => notify(errorText(error)))
    } else {
      void window.panda.window.getState().then(value => setFullscreen(value.fullscreen), () => {})
    }
    return () => {
      unsubscribe()
      void window.panda.window.fullscreen(false).catch(() => {})
    }
  }, [startFullscreen, notify])

  useBackHandler(fullscreen, exitFullscreen)
  useLayoutEffect(() => { if (fullscreen) setEpisodesOpen(false) }, [fullscreen])

  const closeEpisodes = useCallback(() => {
    setEpisodesOpen(false)
    requestAnimationFrame(() => episodesButton.current?.focus({ preventScroll: true }))
  }, [])
  useBackHandler(episodesOpen && !fullscreen, closeEpisodes)

  useEffect(() => {
    if (initialEpisode > 0) {
      setSelected({ episode: initialEpisode, key: initialKey })
      setCurrentEpisode(initialEpisode)
    }
  }, [initialEpisode, initialKey])

  const selectEpisode = useCallback((episode: number, key?: string, manual = true) => {
    setEpisodesOpen(false)
    setSelected({ episode, key, manual })
    setCurrentEpisode(episode || undefined)
  }, [])

  const item: Detail | undefined = result.data ? { ...(enriched.data ?? result.data), ...availability.data,
    ...(result.data.type === 'variety' ? { unit: '期' as const } : {}) } : undefined
  const showEpisodes = Boolean(episodesOpen && !fullscreen && item?.episodes)
  const historyEpisode = history && (availability.data ? episodeToPlay(availability.data, history.episode, history.episodeKey) : history.episode)
  const activeEpisode = currentEpisode ?? historyEpisode ?? 1
  const leaveLoading = () => {
    if (dismissBackLayer()) return
    if (fullscreen) exitFullscreen()
    else back('/')
  }

  return <main className="mobile-watch" data-fullscreen={dataAttr(fullscreen)} data-fullscreen-view={dataAttr(fullscreenView)}>
    <div className="mobile-watch__stage">
      <MediaImage src={item?.backdrop ?? item?.poster} className="mobile-watch__ambient" />
      <div className="mobile-watch__player">
        <Suspense fallback={<div className="player" data-embedded="" data-mini={dataAttr(!fullscreenView)} aria-busy="true" data-waiting="">
          <header className="player__top"><IconButton name="arrow-left" className="icon-btn--lg" label={fullscreen ? t.player.exitFullscreen : t.action.back} onClick={leaveLoading} /></header>
          <div className="player__center"><span className="spinner" role="status" aria-label={extra.loading} /></div>
        </div>}>
          <WatchPlayer
            id={id}
            episode={selected.episode}
            requestedKey={selected.key}
            embedded
            fullscreenLayout={fullscreenView}
            manualSelection={selected.manual}
            onEpisodeChange={setCurrentEpisode}
            onSelectEpisode={selectEpisode}
          />
        </Suspense>
      </div>
    </div>
    <div className="mobile-watch__info" inert={fullscreenView}>
    <div className="mobile-watch__body" inert={showEpisodes} aria-hidden={showEpisodes}>
      {result.error ? <ErrorState error={result.error} retry={result.reload} /> : !item ? <div className="watch-head watch-head--loading" aria-busy="true">
        <span className="skel skel--text" />
        <span className="skel skel--text skel--short" />
      </div> : <>
        <section className="watch-head">
          <div className="watch-head__row">
            <h1 className="watch-head__title">{item.title}</h1>
            <FavoriteButton id={id} compact />
          </div>
          <MetaRow item={item} className="watch-head__meta" region max={4} completion />
          <Synopsis text={item.synopsis ?? ''} mobileItem={item} />
        </section>
        {availability.loading && !availability.data && item.type !== 'movie'
          ? <section className="section"><Spinner /></section>
          : availability.error && item.type !== 'movie'
            ? <section className="section"><ErrorState error={availability.error} retry={availability.reload} /></section>
            : <EpisodePreview item={item} current={activeEpisode} onSelect={selectEpisode} tablet={formFactor === 'tablet'}
              trigger={episodesButton} onOpen={() => setEpisodesOpen(true)} />}
        <Cast people={item.people?.length ? item.people : item.cast} />
        {Boolean(enriched.error) && <section className="section"><ErrorState error={enriched.error} retry={enriched.reload} /></section>}
        {related.error
          ? <section className="section"><ErrorState error={related.error} retry={related.reload} /></section>
          : related.data?.length
            ? <section className="section"><header className="section__head"><h2 className="section__title">{t.detail.related}</h2></header><div className="grid grid--poster">{related.data.slice(0, 9).map(entry => <MediaCard key={entry.id} item={entry} />)}</div></section>
            : null}
      </>}
    </div>
    {showEpisodes && item && <section className="episode-sheet" aria-label={extra.allEpisodes} onKeyDown={event => {
      if (event.key === 'Escape') { event.preventDefault(); closeEpisodes() }
    }}>
      <EpisodePicker item={item} current={activeEpisode} onSelect={selectEpisode}
        title={<h2 className="section__title">{t.detail.episodes}</h2>}
        close={<button type="button" className="icon-btn" aria-label={t.action.close} onClick={closeEpisodes} autoFocus><Icon name="close" /></button>} />
    </section>}
    </div>
  </main>
}

export function DetailPage({ id }: { id: string }) {
  const [prepareAt] = useState(() => performance.now() + DWELL_MS)
  const result = useRemote(() => window.panda.data.subject(id), [id])
  const enriched = useRemote(() => window.panda.data.detail(id), [id])
  const related = useRemote(() => window.panda.data.related(id), [id])
  const catalogueRevision = useCatalogueRevision(id)
  const availability = useRemote(() => window.panda.data.availability(id), [id, catalogueRevision], true)
  const { state } = useUser()
  const history = state.history.find(entry => entry.id === id)
  const preferredEpisode = history?.episode ?? 1
  const historyEpisode = availability.data ? episodeToPlay(availability.data, preferredEpisode, history?.episodeKey) : preferredEpisode
  const historyKey = availability.data?.episodeKeys?.[historyEpisode - 1]
  const historyQuality = state.settings.quality
  const hasAvailability = Boolean(availability.data)
  // Someone who stays on the page is likely to press play: the source for the episode they
  // would get is chosen meanwhile, so the picture comes at once. A failure here is not theirs to see.
  useEffect(() => {
    if (!hasAvailability) return
    const timer = setTimeout(() => void window.panda.data.playback(id, historyEpisode,
      playbackPreferences.wantedQuality({ quality: historyQuality }), historyKey).catch(() => {}), Math.max(0, prepareAt - performance.now()))
    return () => clearTimeout(timer)
  }, [id, prepareAt, hasAvailability, historyEpisode, historyKey, historyQuality])
  if (result.error) return <main className="page"><ErrorState error={result.error} retry={result.reload} /></main>
  if (!result.data) return <main className="page"><SkeletonGrid count={7} /></main>
  const item: Detail = { ...(enriched.data ?? result.data), ...availability.data }
  return <main className="page page--bleed">
    <div className="detail__backdrop"><MediaImage src={item.backdrop ?? item.poster} className="detail__bg" eager ambient={!item.backdrop} /><div className="detail__shade" /></div>
    <div className="detail__head"><PosterBox item={item} className="detail__poster" /><div className="detail__info"><div className="detail__identity"><h1 className="detail__title">{item.title}</h1>
      {item.originalTitle && item.originalTitle !== item.title && <div className="detail__orig">{item.originalTitle}</div>}<MetaRow item={item} className="detail__meta" region max={3} completion /></div>
      <div className="detail__body"><div className="detail__actions"><a className="btn btn--primary btn--lg" href={`#/play/${id}`}><Icon name="play" />{playLabel(item, history)}</a><FavoriteButton id={id} /></div>
      {item.synopsis && <Synopsis text={item.synopsis} />}
      {(item.directors?.length || item.cast?.length) ? <dl className="credits">{item.directors?.length ? <div><dt>{t.detail.director}</dt><dd>{item.directors.join(' / ')}</dd></div> : null}{item.cast?.length ? <div><dt>{t.detail.starring}</dt><dd>{item.cast.map(person => person.name).join(' / ')}</dd></div> : null}</dl> : null}</div>
    </div></div>
    {availability.loading && !availability.data && item.type !== 'movie' ? <section className="section"><Spinner /></section> : availability.error && item.type !== 'movie' ? <section className="section"><ErrorState error={availability.error} retry={availability.reload} /></section> : <EpisodeSection item={item} current={history && historyEpisode} />}
    <Cast people={item.people?.length ? item.people : item.cast} />
    {Boolean(enriched.error) && <section className="section"><ErrorState error={enriched.error} retry={enriched.reload} /></section>}
    {related.error ? <section className="section"><ErrorState error={related.error} retry={related.reload} /></section> : related.data?.length ? <Shelf title={t.detail.related}>{related.data.map(entry => <MediaCard key={entry.id} item={entry} />)}</Shelf> : null}
  </main>
}

export function RecoveryPage({ error }: { error: unknown }) {
  const user = useUser()
  const recovery = useRemote(() => window.panda.user.recovery(), [])
  const confirm = useConfirm()
  const notify = useNotify()
  const [busy, setBusy] = useState(false)
  const restore = async (backup: boolean) => {
    if (!await confirm({ title: backup ? extra.restoreConfirm : extra.resetConfirm, confirm: backup ? extra.restoreBackup : extra.resetData, danger: !backup })) return
    setBusy(true)
    try { await window.panda.user.recover(backup); user.reload() }
    catch (problem) { notify(errorText(problem)); recovery.reload() }
    finally { setBusy(false) }
  }
  const exportFile = async () => {
    setBusy(true)
    try { if ((await window.panda.user.exportRecovery()).status === 'saved') notify(extra.recoveryExported) }
    catch (problem) { notify(errorText(problem)) }
    finally { setBusy(false) }
  }
  if (!recovery.data?.needed) return <main className="page"><ErrorState error={recovery.error ?? error} retry={user.reload} /></main>
  return <main className="page"><header className="page__head"><h1 className="page__title">{extra.stateCorrupt}</h1></header><div className="settings__body">
    <p>{recovery.data.canExport === false ? extra.mobileRecoveryDescription : extra.recoveryDescription}</p><div className="detail__actions">
      {recovery.data.canExport !== false && <button className="btn" disabled={busy} onClick={() => void exportFile()}>{extra.exportRecovery}</button>}
      {recovery.data.canRestore && <button className="btn btn--primary" disabled={busy} onClick={() => void restore(true)}>{extra.restoreBackup}</button>}
      <button className="btn btn--danger" disabled={busy} onClick={() => void restore(false)}>{extra.resetData}</button>
      <button className="btn btn--ghost" disabled={busy} onClick={user.reload}>{t.action.retry}</button>
    </div></div></main>
}

/** Everything one person worked on. Their name and the list are asked for together; the name arrives first. */
export function PersonPage({ id }: { id: string }) {
  const person = useRemote(() => window.panda.data.person(id), [id])
  const load = useCallback((cursor?: string) => window.panda.data.personWorks(id, cursor), [id])
  if (person.error) return <main className="page"><ErrorState error={person.error} retry={person.reload} /></main>
  return <main className="page"><header className="page__head page__head--person">
    <span className="cast__avatar">{person.data && <MediaImage src={person.data.photo} eager fallback={avatarText(person.data.name)} />}</span>
    <div className="page__heading"><div className="page__kicker">{extra.personWorks}</div><h1 className="page__title">{person.data?.name ?? extra.loading}</h1></div>
  </header><PagedGrid load={load} cacheKey={`/person/${id}`} /></main>
}

export function SearchPage({ query }: { query: string }) {
  const result = useRemote<SearchResults>(async () => {
    if (!query) return { items: [] }
    const { data } = window.panda
    return data.searchResults ? data.searchResults(query) : { items: await data.search(query) }
  }, [query], true, query)
  const formFactor = useDeviceLayout(window.panda?.app.platform ?? 'win32')
  const isPhone = formFactor === 'phone'
  const [selectedType, setType] = useState('')
  const { dispatch } = useUser()
  const notify = useNotify()
  useEffect(() => { void dispatch({ type: 'search:add', query }).catch(error => notify(errorText(error))) }, [query, dispatch])
  const present = mediaTypes.filter(value => result.data?.items.some(item => item.type === value))
  const type = present.find(value => value === selectedType) ?? ''
  const rows = (result.data?.items ?? []).filter(item => !type || item.type === type)
  const best = rows[0]
  const warning = result.error && best ? errorText(result.error) : result.data?.warning?.message
  const warningText = formFactor === 'desktop' ? `${extra.partialSearch} · ${warning}` : extra.partialSearch
  const exact = best && best.title.toLowerCase().includes(query.trim().toLowerCase())
  const cards = exact ? rows.slice(1) : rows
  return <main className="page">
    {isPhone ? <>
      <h1 className="sr-only">{query || t.search.label}</h1>
      {present.length > 1 && <div className="m-search-tabs"><Tabs variant="plain" value={type} items={[{ value: '', label: t.search.all }, ...present.map(value => ({ value, label: t.nav[value] }))]} onChange={setType} /></div>}
    </> : <header className="page__head"><div className="page__heading"><div className="page__kicker">{t.search.results}</div><h1 className="page__title">{query || t.search.label}</h1></div>{present.length > 1 && <div className="page__tools"><Tabs variant="plain" value={type} items={[{ value: '', label: t.search.all }, ...present.map(value => ({ value, label: t.nav[value] }))]} onChange={setType} /></div>}</header>}
    {warning && <div className="setrow search-warning" role="status" aria-busy={result.loading}>
      <span className="setrow__label">{result.loading ? extra.loading : warningText}</span>
      <button className="btn btn--sm" onClick={result.reload} disabled={result.loading}>{t.action.retry}</button>
    </div>}
    {!best ? result.loading ? <SkeletonGrid /> : result.error ? <ErrorState error={result.error} retry={result.reload} context={extra.searchIncomplete} /> : <EmptyState icon="search-x" text={t.search.empty} /> : <div className="fade-in" key={`${query}:${type}`}>
      {exact && <div className="feature"><a className="poster feature__poster" href={`#/detail/${best.id}`} tabIndex={-1}><MediaImage src={best.poster} fallback={<span className="card__fallback">{best.title}</span>} /></a><div><h2 className="feature__title"><a href={`#/detail/${best.id}`} title={best.title}>{best.title}</a></h2><MetaRow item={best} className="feature__meta" region />{(best.synopsis || best.tagline) && <p className="feature__tagline">{best.synopsis || best.tagline}</p>}<div className="feature__actions"><a className="btn btn--primary" href={`#/play/${best.id}`}><Icon name="play" />{t.action.play}</a><a className="btn" href={`#/detail/${best.id}`}>{t.action.detail}</a></div></div></div>}
      {cards.length > 0 && <div className="grid grid--poster">{cards.map(item => <MediaCard key={item.id} item={item} />)}</div>}
    </div>}
  </main>
}

export function LibraryPage({ historyTab }: { historyTab: boolean }) {
  const route = useRoute()
  const { state, dispatch } = useUser()
  const confirm = useConfirm()
  const notify = useNotify()
  const ids = historyTab ? state.history.map(entry => entry.id) : state.favorites
  const clear = async () => {
    if (!await confirm({ title: t.me.clearHistoryTitle, confirm: t.action.clear, danger: true })) return
    try { await dispatch({ type: 'history:clear' }); notify(t.toast.cleared) } catch (error) { notify(errorText(error)) }
  }
  return <main className="page"><h1 className="sr-only">{historyTab ? t.me.history : t.me.favorites}</h1><header className="page__head"><Tabs variant="title" value={historyTab ? 'history' : 'favorites'} items={[{ value: 'favorites', label: t.me.favorites }, { value: 'history', label: t.me.history }]} onChange={value => go(value === 'history' ? '/me/history' : '/me/favorites', { replace: true })} /><div className="page__tools">{historyTab && state.history.length > 0 && <button className="text-btn" onClick={() => void clear()}>{t.action.clear}</button>}</div></header>
    <LibraryResults key={route.key} cacheKey={pageMemoryKey(route.path, route.query)} ids={ids} historyTab={historyTab} history={state.history} />
  </main>
}

function LibraryResults({ ids, historyTab, history, cacheKey }: { ids: string[]; historyTab: boolean; history: HistoryEntry[]; cacheKey: string }) {
  const mobile = isMobilePlatform(window.panda?.app.platform)
  const { dispatch } = useUser()
  const notify = useNotify()
  const removeFavorite = async (id: string) => {
    try { await dispatch({ type: 'favorite:remove', id }); notify(t.toast.unfavorited) }
    catch (error) { notify(errorText(error)) }
  }
  const result = usePagedLibrary(ids, cacheKey)
  const retryTarget = useRef<string | undefined>(undefined)
  const sentinel = useRef<HTMLDivElement>(null)
  const more = useRef(result.more)
  more.current = result.more
  useEffect(() => {
    const id = retryTarget.current
    if (!id || !result.items.some(item => item.id === id)) return
    const target = document.querySelector<HTMLElement>(`.card[data-id="${CSS.escape(id)}"] .card__link`)
    if (target) { target.focus({ preventScroll: true }); retryTarget.current = undefined }
  }, [result.items])
  useEffect(() => {
    if (!result.hasMore || result.loading || result.error || !sentinel.current) return
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting ?? entry.intersectionRatio > 0)) more.current() }, { rootMargin: '300px' })
    observer.observe(sentinel.current)
    return () => observer.disconnect()
  }, [result.hasMore, result.loading, result.error])
  const byId = new Map(result.items.map(item => [item.id, item]))
  const positions = new Map(ids.map((id, index) => [id, index]))
  const failureText = (code: string) => code === 'NOT_FOUND' ? extra.notFound : code === 'TIMEOUT' ? extra.timeout : code === 'NETWORK' ? t.state.offline : code === 'RATE_LIMITED' ? extra.rateLimited : extra.unavailable
  return <>
    {!result.loaded && result.loading ? <SkeletonGrid wide={historyTab} /> : result.items.length ? historyTab ? groupHistory(history.filter(entry => byId.has(entry.id))).map(group => <section className="group" key={group.label}><h2 className="group__label">{group.label}</h2><div className="grid grid--wide">{group.items.map(entry => <ContinueCard history={entry} item={byId.get(entry.id)!} key={entry.id} />)}</div></section>) : <div className="grid grid--poster">{result.items.map(item => <MediaCard item={item} key={item.id} />)}</div> : !ids.length ? <EmptyState icon={historyTab ? 'history' : 'bookmark'} text={historyTab ? t.me.emptyHistory : t.me.emptyFavorites} /> : null}
    {result.failures.length > 0 && <section className="setgroup library-failures"><h2 className="setgroup__label">{extra.partialMetadata}</h2>{result.failures.map(failure => {
      const position = positions.get(failure.id)
      if (position === undefined) return null
      const index = position + 1
      return <div className="setrow" key={failure.id}>
        <span className="setrow__label">{fmt(extra.libraryItem, { index })}
          {mobile ? <span className="setrow__value">{failureText(failure.code)}</span> : ` · ${failureText(failure.code)}`}
        </span>
        <div className="setrow__side">
          <button className="btn btn--sm" disabled={result.loading} aria-label={fmt(extra.retryLibraryItem, { index })} onClick={() => { retryTarget.current = failure.id; result.retry(failure.id) }}>{t.action.retry}</button>
          {historyTab ? <HistoryRemoveButton history={history[position]} label={fmt(extra.removeLibraryItem, { index })} />
            : <button className="btn btn--sm" onClick={() => void removeFavorite(failure.id)}>{extra.removeFavorite}</button>}
        </div>
      </div>
    })}</section>}
    {Boolean(result.error) && <ErrorState error={result.error} retry={result.more} />}
    {result.loaded && result.loading ? <Spinner /> : result.hasMore && !result.error ? <div className="library-more" ref={sentinel}><button className="btn" onClick={result.more}>{extra.loadMore}</button></div> : ids.length > 0 && result.loaded && !result.error && result.failures.length === 0 ? <p className="list-end">{t.channel.end}</p> : null}
  </>
}

// Version and download progress updates shouldn't rebuild the playback menus.
const SettingsSwitch = memo(function SettingsSwitch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (next: boolean) => void }) {
  const mobile = isMobilePlatform(window.panda?.app.platform)
  return mobile
    ? <button type="button" role="switch" className="switch" aria-label={label} aria-checked={checked}
      data-checked={dataAttr(checked)} onClick={() => onChange(!checked)}><span className="switch__thumb" /></button>
    : <Switch.Root className="switch" checked={checked} onCheckedChange={onChange} aria-label={label}><Switch.Thumb className="switch__thumb" /></Switch.Root>
})

/** 设置中心的卡：标题 + 右侧小字说明，和 TV SettingsScreen 的 settingCard 一致 */
function SettingCard({ title, sub, icon, children }: { title: string; sub?: string; icon: IconName; children: React.ReactNode }) {
  return <section className="setcard">
    <header className="setcard__head">
      <h2 className="setcard__title"><Icon name={icon} size="sm" />{title}</h2>
      {sub && <span className="setcard__sub">{sub}</span>}
    </header>
    <div className="setcard__body">{children}</div>
  </section>
}

const PlaybackSettings = memo(function PlaybackSettings({ mobile }: { mobile: boolean }) {
  const { state, dispatch } = useUser()
  const notify = useNotify()
  const change = (patch: Partial<Settings>) => void dispatch({ type: 'settings', patch }).catch(error => notify(errorText(error)))
  const { quality, speed } = state.settings
  const danmuOn = state.settings.danmuEnabled ?? DEFAULT_DANMU.enabled
  const Choice = mobile && typeof PointerEvent !== 'undefined' ? MobilePlayerPicker : SelectMenu
  return <SettingCard title="播放" sub="连播 · 片头 · 清晰度" icon="sliders">
    {(['autoNext', 'skipIntro'] as const).map(key => {
      const label = t.settings[key]
      const checked = state.settings[key]
      return <div className="setrow" key={key}>
        <span className="setrow__label">{label}</span>
        <SettingsSwitch label={label} checked={checked} onChange={next => change({ [key]: next })} />
      </div>
    })}
    <div className="setrow">
      <span className="setrow__label">{extra.danmuDefaultEnabled}</span>
      <SettingsSwitch label={extra.danmuDefaultEnabled} checked={danmuOn}
        onChange={next => change({ danmuEnabled: next })} />
    </div>
    <div className="setrow">
      <span className="setrow__label">{t.settings.quality}</span>
      <Choice anchored className="select" label={t.settings.quality} items={QUALITIES.map(value => ({ value, label: value }))} value={quality} onChange={quality => change({ quality })}>
        <span>{quality}</span><Icon name="chevron-down" size="sm" />
      </Choice>
    </div>
    <div className="setrow">
      <span className="setrow__label">{t.settings.speed}</span>
      <Choice anchored className="select" label={t.settings.speed} items={SPEEDS.map(value => ({ value, label: speedLabel(value) }))} value={speed} onChange={speed => change({ speed })}>
        <span>{speedLabel(speed)}</span><Icon name="chevron-down" size="sm" />
      </Choice>
    </div>
  </SettingCard>
})

const AppearanceSettings = memo(function AppearanceSettings({ mobile }: { mobile: boolean }) {
  const { state, dispatch } = useUser()
  const notify = useNotify()
  const active = state.settings.accent ?? DEFAULT_ACCENT
  return <SettingCard title="个性设置" sub="主题色" icon="eye">
    <div className="setrow setrow--accents">
      <span className="setrow__label">{extra.themeColor}</span>
      <div className="accents" role="radiogroup" aria-label={extra.themeColor}>
        {[ACCENTS, GRADIENTS].map((row, rowIndex) => <div className="accents__row" key={rowIndex}>
          {row.map(accent => {
            const value = accentValue(accent)
            return <button key={accent.key} type="button" role="radio"
              className="accents__dot" aria-checked={active === value} aria-label={accent.name}
              data-active={dataAttr(active === value)} data-grad={dataAttr(Boolean(accent.stops))}
              style={{ '--dot': accent.stops ? value : accent.color } as React.CSSProperties}
              onClick={() => void dispatch({ type: 'settings', patch: { accent: value } })
                .then(() => applyAccent(value))
                .catch(error => notify(errorText(error)))} />
          })}
        </div>)}
      </div>
    </div>
  </SettingCard>
})

export async function measureOnce(): Promise<number> {
  const started = performance.now()
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 6000)
    const response = await fetch(`${apiBase()}/api/config?p=web&t=${Date.now()}`, { signal: controller.signal, cache: 'no-store' })
    clearTimeout(timer)
    if (!response.ok) return -1
    return Math.round(performance.now() - started)
  } catch { return -1 }
}

export const SettingsPage = memo(function SettingsPage({ tablet }: { tablet: boolean }) {
  const { dispatch } = useUser()
  const confirm = useConfirm()
  const notify = useNotify()
  const info = useRemote(() => window.panda.app.info(), [])
  const [checking, setChecking] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [downloadPercent, setDownloadPercent] = useState<number>()
  const [update, setUpdate] = useState<{ version?: string; message: string; showReleases?: boolean; canDownload?: boolean; downloaded?: boolean }>()
  const support = useSupport()
  const [supportOpen, setSupportOpen] = useState(false)
  const [cleaning, setCleaning] = useState(false)
  useEffect(() => window.panda.app.onUpdateProgress(({ transferred, total }) => {
    setDownloadPercent(total > 0 ? Math.min(100, Math.floor((transferred / total) * 100)) : undefined)
  }), [])
  const clear = async (what: 'history' | 'search') => {
    if (!await confirm({ title: what === 'history' ? t.me.clearHistoryTitle : t.settings.clearSearchesTitle, confirm: t.action.clear, danger: true })) return
    try { await dispatch({ type: what === 'history' ? 'history:clear' : 'search:clear' }); notify(t.toast.cleared) } catch (error) { notify(errorText(error)) }
  }
  const check = async () => {
    setChecking(true)
    setUpdate(undefined)
    setDownloadPercent(undefined)
    try {
      const result = await window.panda.app.checkUpdate()
      if (result.status === 'available') {
        setUpdate({ version: result.version, message: fmt(extra.updateAvailable, { v: result.version }), showReleases: result.canOpenReleases, canDownload: result.canDownload })
      }
      else setUpdate({ message: result.status === 'current' ? t.settings.upToDate : extra.updateUnpublished })
    } catch (error) { setUpdate({ message: errorText(error) }) }
    finally { setChecking(false) }
  }
  const platform = info.data?.platform ?? window.panda?.app.platform ?? 'win32'
  const isWindows = platform === 'win32'
  const isAndroid = platform === 'android'
  const isAppleMobile = platform === 'ios' || platform === 'ipados'
  const installAndroid = async () => {
    setInstalling(true)
    try { await window.panda.app.installUpdate() }
    catch (error) { notify(errorText(error)) }
    finally { setInstalling(false) }
  }
  const installReady = async (version?: string) => {
    const title = fmt(isWindows ? extra.updateReadyConfirm : extra.updateReadyOpenConfirm, { v: version ?? '' })
    const confirmLabel = isWindows ? extra.updateInstallNow : extra.updateOpenPackage
    if (!await confirm({ title, confirm: confirmLabel })) return
    setInstalling(true)
    try { await window.panda.app.installUpdate() }
    catch (error) { setInstalling(false); notify(errorText(error)) }
    finally { if (!isWindows) setInstalling(false) }
  }
  const download = async () => {
    if (isAppleMobile) {
      setDownloading(true)
      try {
        await window.panda.app.downloadUpdate()
        notify(extra.updateIpaOpened)
      } catch (error) { notify(errorText(error)) }
      finally { setDownloading(false) }
      return
    }
    if (isAndroid) {
      if (update?.downloaded) { await installAndroid(); return }
      setDownloading(true)
      setDownloadPercent(0)
      let ready = false
      try {
        ready = await window.panda.app.downloadUpdate()
        if (ready) setUpdate(current => current ? { ...current, downloaded: true } : current)
      } catch (error) { notify(errorText(error)) }
      finally { setDownloading(false); setDownloadPercent(undefined) }
      if (ready) await installAndroid()
      return
    }
    if (update?.downloaded) { await installReady(update.version); return }
    setDownloading(true)
    setDownloadPercent(0)
    let ready = false
    try {
      ready = await window.panda.app.downloadUpdate()
      if (ready) setUpdate(current => current ? { ...current, downloaded: true } : current)
    } catch (error) { notify(errorText(error)) }
    finally { setDownloading(false); setDownloadPercent(undefined) }
    if (ready) await installReady(update?.version)
  }
  const downloadLabel = isAppleMobile
    ? extra.updateDownloadIpa
    : downloading
      ? (downloadPercent !== undefined && downloadPercent > 0 ? fmt(extra.updateDownloadingProgress, { percent: downloadPercent }) : extra.updateDownloading)
      : update?.downloaded ? (isAndroid ? extra.updateInstallApk : (isWindows ? extra.updateInstallNow : extra.updateOpenPackage)) : extra.updateDownload
  const mobile = isAndroid || isAppleMobile
  // 清理缓存：和 TV「缓存与数据 › 一键清理」同义——只清海报/板块磁盘缓存，
  // 收藏和观看记录不受影响，所以不碰 history / search。取消时不提示成功。
  const cleanAll = async () => {
    if (!await confirm({ title: '清理本机缓存？收藏和观看记录不受影响', confirm: '清理', danger: true })) return
    setCleaning(true)
    try {
      try {
        Object.keys(localStorage).filter(key => key.startsWith('xingmu.boards.') || key.startsWith('xingmu.meta.') || key.startsWith('xingmu.img.')).forEach(key => localStorage.removeItem(key))
      } catch { /* 隐私模式 */ }
      notify('已清理')
    } finally { setCleaning(false) }
  }
  return <main className="page settings">
    {!tablet && <header className="page__head"><h1 className="page__title">{t.settings.title}</h1></header>}
    <div className="settings__body"><div className="setcards">
    <PlaybackSettings mobile={mobile} />
    <AppearanceSettings mobile={mobile} />
    <SettingCard title="缓存与数据" sub="海报缓存 · 记录" icon="history">
      <div className="setrow">
        <span className="setrow__label">清理缓存</span>
        <button className="btn btn--sm" disabled={cleaning} onClick={() => void cleanAll()}>{cleaning ? '清理中…' : '开始清理'}</button>
      </div>
      <div className="setrow">
        <span className="setrow__label">{mobile ? extra.watchHistory : t.settings.clearHistory}</span>
        <button className="btn btn--sm" aria-label={mobile ? t.settings.clearHistory : undefined} onClick={() => void clear('history')}>{t.action.clear}</button>
      </div>
      <div className="setrow">
        <span className="setrow__label">{mobile ? extra.searchHistory : t.settings.clearSearches}</span>
        <button className="btn btn--sm" aria-label={mobile ? t.settings.clearSearches : undefined} onClick={() => void clear('search')}>{t.action.clear}</button>
      </div>
    </SettingCard>
    <SettingCard title="关于与更新" sub="版本 · 更新" icon="info"><div className="about"><img className="about__mark" src={logo} alt="" /><div><div className="about__name">{t.app.name}</div>{info.data && <div className="about__version">{fmt(t.app.version, { v: info.data.version })}</div>}</div><button className="btn btn--sm" disabled={checking || downloading || installing} onClick={() => void check()}>{checking ? extra.updateChecking : t.settings.checkUpdate}</button></div>
      <div role="status">{update && <div className="setrow setrow--update">
        <div className="setrow__info">
          <span className="setrow__label">{update.message}</span>
          {isAppleMobile && update.canDownload && <span className="setrow__hint">{extra.updateIpaHint}</span>}
          {isAndroid && downloading && <div className="update-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={downloadPercent ?? 0}><span className="update-progress__fill" style={{ width: `${downloadPercent ?? 0}%` }} /></div>}
        </div>
        {update.canDownload && <div className="setrow__side">
          <button className="btn btn--primary btn--sm" disabled={downloading || installing} onClick={() => void download()}>{downloadLabel}</button>
        </div>}
      </div>}</div>
      {/* 关于里也留客服入口，和 TV「关于与更新」卡一致 */}
      {support && <div className="setrow">
        <span className="setrow__label">联系{support.type === 'wx' ? '客服' : '公众号'}</span>
        <button type="button" className="btn btn--sm" onClick={() => setSupportOpen(true)}>{support.name || '查看'}</button>
      </div>}
      {supportOpen && support && <div className="me-kefu__panel" role="dialog" aria-label="联系客服">
        <header><b>{support.type === 'wx' ? '微信客服' : '公众号'}</b><button type="button" className="me-link" onClick={() => setSupportOpen(false)}>关闭</button></header>
        {support.qr && <img src={support.qr} alt="" />}
        {support.name && <p>{support.type === 'wx' ? '微信扫一扫加客服' : '微信扫码关注'}：<b>{support.name}</b></p>}
      </div>}
      {Boolean(info.error) && <ErrorState error={info.error} retry={info.reload} />}
      <AboutNotices />
    </SettingCard>
  </div></div></main>
})
