// 「我的订单」独立页：手机单列卡 / PC 表格式，三端同一套字段与文案。
// 字段：卡种、金额（卡密单显示「卡密」不显示 ¥0）、支付方式、状态、时间、订单号、到期。
import { useEffect, useState } from 'react'
import { back, go } from './router'
import { listOrders, type Order } from './account'
import { useDeviceLayout } from './device'
import { orderTitle } from './account-format'

function fmtTime(at?: number): string {
  if (!at) return '—'
  const date = new Date(at)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function fmtDay(at?: number): string {
  if (!at) return ''
  const date = new Date(at)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** 订单状态：待付款 / 已开通 / 已过期（已开通但卡已过期时显示已过期） */
function statusOf(order: Order) {
  if (order.status !== 'done') return { key: 'pending', text: '待付款' }
  if (Number(order.days) === 0) return { key: 'done', text: '已开通' }
  if (order.expireAt && order.expireAt < Date.now()) return { key: 'over', text: '已过期' }
  return { key: 'done', text: '已开通' }
}

const FILTERS = [
  { key: 'all', label: '全部' },
  { key: 'done', label: '已开通' },
  { key: 'pending', label: '待付款' },
] as const

export function MeOrdersPage() {
  const [orders, setOrders] = useState<Order[] | null>(null)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState<string>('all')
  const [openId, setOpenId] = useState('')
  const [copied, setCopied] = useState('')
  const formFactor = useDeviceLayout(window.panda?.app.platform ?? 'win32')

  useEffect(() => {
    let dead = false
    listOrders()
      .then(list => { if (!dead) setOrders(list) })
      .catch((cause: unknown) => { if (!dead) setError(cause instanceof Error ? cause.message : '订单读取失败') })
    return () => { dead = true }
  }, [])

  const all = orders ?? []
  const list = all.filter(order => {
    if (filter === 'all') return true
    const status = statusOf(order).key
    if (filter === 'pending') return status === 'pending'
    return status === 'done' || status === 'over'
  })

  const copyId = async (id: string) => {
    try {
      await navigator.clipboard.writeText(id)
      setCopied(id)
      setTimeout(() => setCopied(current => current === id ? '' : current), 1600)
    } catch {
      setCopied('')
    }
  }

  return <main className="page orders">
    {formFactor !== 'tablet' && <header className="page__head">
      <button type="button" className="me-link" onClick={() => back()}>‹ 返回</button>
      <h1 className="page__title">我的订单</h1>
    </header>}

    <div className="orders__bar">
      <div className="orders__filters">
        {FILTERS.map(item => <button
          type="button"
          key={item.key}
          className={`orders__chip${filter === item.key ? ' is-on' : ''}`}
          onClick={() => setFilter(item.key)}
        >{item.label}</button>)}
      </div>
      <span className="orders__count">{orders == null ? '读取中…' : `${all.length} 笔`}</span>
    </div>

    {error && <p className="me-form__error">{error}</p>}
    {orders == null && !error && <p className="acc-line">读取中…</p>}
    {orders != null && !all.length && <section className="orders__empty">
      <p className="orders__empty-text">暂无订单</p>
      <p className="acc-line acc-hint">开通会员后，这里会记录每一笔开通、续费和卡密激活。</p>
      <button type="button" className="me-btn orders__empty-btn" onClick={() => go('/me')}>去开通会员</button>
    </section>}
    {orders != null && all.length > 0 && !list.length && <p className="acc-line acc-hint">这个筛选下没有订单。</p>}

    {list.length > 0 && formFactor === 'desktop' && <div className="orders__head">
      <span>卡种 / 下单时间</span><span>金额</span><span>支付方式</span><span>状态</span><span>时间</span><span>操作</span>
    </div>}

    {list.map(order => {
      const status = statusOf(order)
      const open = openId === order.id
      return <section className={`orders__item${open ? ' is-open' : ''}`} key={order.id}>
        <button type="button" className="orders__row" onClick={() => setOpenId(open ? '' : order.id)}>
          <span className="orders__cell orders__cell--main">
            <b>{orderTitle(order)}</b>
            <em>{order.pay === 'card' ? '卡密激活' : '扫码支付'} · {fmtTime(order.createdAt)}</em>
          </span>
          <span className="orders__cell orders__cell--amount">{order.price > 0 ? `¥${order.price}` : (order.pay === 'card' ? '卡密' : '—')}</span>
          <span className="orders__cell orders__cell--pay">{order.pay === 'card' ? '卡密' : '扫码'}</span>
          <span className={`orders__cell orders__cell--status is-${status.key}`}>{status.text}</span>
          <span className="orders__cell orders__cell--time">{fmtTime(order.createdAt)}</span>
          <span className="orders__cell orders__cell--action">
            {status.key === 'pending' ? '去支付' : (open ? '收起' : '查看')}
          </span>
        </button>
        {open && <div className="orders__more">
          <p className="acc-line">订单号 <b className="acc-mono">{order.id}</b>
            <button type="button" className="me-link orders__copy" onClick={() => void copyId(order.id)}>{copied === order.id ? '已复制' : '复制'}</button>
          </p>
          {order.cardCode && <p className="acc-line">卡密 <b className="acc-mono">{order.cardCode}</b></p>}
          {order.expireAt ? <p className="acc-line">有效期至 {fmtDay(order.expireAt)}</p> : null}
          {status.key === 'pending' && <p className="acc-line acc-hint">这笔还没付款。点「去支付」回到会员页，扫码后把截图和账号名发给客服「小星」。</p>}
        </div>}
      </section>
    })}
  </main>
}