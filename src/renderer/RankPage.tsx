// 榜单：首页 rank 栏目单独成页（TV 端是独立「榜单」tab，手机/PC 也照这个来）
import { useState } from 'react'
import type { RankBoard } from '../contract/types'
import { rankSub } from '../contract/rules'
import { EmptyState, ErrorState, PosterBox, SkeletonCard } from './components'
import { useDeviceLayout } from './device'
import { useRemote } from './state'

function BoardList({ board, bare = false }: { board: RankBoard; bare?: boolean }) {
  return <section className="rankpage__board">
    {!bare && <header className="rankpage__head">
      <h2 className="rankpage__title">{board.title}</h2>
      {board.more && <a className="text-btn rankpage__more" href={`#${board.more}`}>更多</a>}
    </header>}
    <ol className="rank__list">
      {board.items.map((item, i) => <li key={`${board.title}-${item.id}`}>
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
  </section>
}

export function RankPage() {
  const result = useRemote(() => window.panda.data.home(), [])
  const formFactor = useDeviceLayout(window.panda?.app.platform ?? 'win32')
  const boards = (result.data?.shelves ?? []).flatMap(shelf => shelf.kind === 'rank' ? shelf.boards : [])
  const [selected, setSelected] = useState('')
  const active = boards.find(board => board.title === selected) ?? boards[0]

  return <main className="page rankpage">
    <header className="page__head">
      <h1 className="page__title">榜单</h1>
    </header>
    {result.error ? <section className="section"><ErrorState error={result.error} retry={result.reload} /></section>
      : result.loading && !result.data ? <div className="rankpage__grid">{Array.from({ length: 3 }, (_, i) => <SkeletonCard key={i} />)}</div>
        : !boards.length ? <EmptyState icon="star" text="榜单还没准备好，稍后再看" />
          : formFactor === 'phone' ? <>
            <div className="rankpage__tabbar">
              <div className="rankpage__tabs" role="tablist">
                {boards.map(board => <button key={board.title} type="button" role="tab" className="rankpage__tab"
                  aria-selected={board.title === active?.title} data-active={board.title === active?.title || undefined}
                  onClick={() => setSelected(board.title)}>{board.title}</button>)}
              </div>
              {active?.more && <a className="text-btn rankpage__more" href={`#${active.more}`}>更多</a>}
            </div>
            {active && <BoardList board={active} key={active.title} bare />}
          </> : <div className="rankpage__grid">
            {boards.map(board => <BoardList board={board} key={board.title} />)}
          </div>}
  </main>
}