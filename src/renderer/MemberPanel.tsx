import { useEffect, useMemo, useState } from 'react'
import { activate, apiBase, createOrder, daysLeftText, savedToken, useAccount, type Card } from './account'
import { cardPlatformAvailable } from './account-format'

interface Preview {
  mode: 'upgrade' | 'renew'
  kind: string
  fromKind: string
  days: number
  bonus: number
  carryDays: number
  totalDays: number
  endAt: number
  leftBefore: number
}

interface PlansPayload {
  plans?: Card[]
  cards?: Card[]
  qrUrl: string
  payWx: string
  payAli: string
  kefu: string
  payEnable?: { qr?: boolean; redeem?: boolean }
}

const absUrl = (raw: string) => {
  if (!raw) return ''
  if (/^https?:\/\//i.test(raw)) return raw
  return raw.startsWith('/') ? `${apiBase()}${raw}` : raw
}

const trimPrice = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0+$/, '').replace(/\.$/, ''))

const PLAT_LABEL: Record<string, string> = { android: '安卓', tv: 'TV', ios: 'iOS', desktop: 'PC' }
const PLATS = ['android', 'tv', 'ios', 'desktop']

const formatDay = (ms: number) => {
  if (!ms) return '长期'
  const date = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

const cardTitleOf = (kind: string) => ({ free: '免费卡', month: '月卡', year: '年卡', forever: '永久卡' } as Record<string, string>)[kind] || '旧卡'
const cardTitle = (card: Card) => card.name || cardTitleOf(card.kind)

const daysText = (card: Card) => {
  if (card.kind === 'forever' || card.days <= 0) return '长期有效'
  if (card.kind === 'free') return `试用 ${card.days} 天`
  return card.bonusDays > 0 ? `${card.days} 天 + 送 ${card.bonusDays} 天` : `${card.days} 天`
}

/**
 * 会员卡：四张卡（免费 / 月 / 年 / 永久），卡上只留一句席位（最多同时登录几台）。
 * 支付方式不在卡面上：点某张卡之后才判断 payEnable（扫码 / 卡密 / 联系客服）。
 */
export function MemberPanel({ onDone, onClose, redeemOnly }: {
  onDone?: () => void
  onClose?: () => void
  redeemOnly?: boolean
}) {
  const account = useAccount()
  const [data, setData] = useState<PlansPayload>()
  const [chosen, setChosen] = useState<Card | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [pay, setPay] = useState<{ qr: boolean; redeem: boolean }>({ qr: true, redeem: true })
  const [preview, setPreview] = useState<Preview | null>(null)
  const [payMode, setPayMode] = useState<'qr' | 'redeem'>('qr')
  const [order, setOrder] = useState<{ busy: boolean; msg: string }>({ busy: false, msg: '' })
  const [showRedeem, setShowRedeem] = useState(!!redeemOnly)

  useEffect(() => {
    let alive = true
    void fetch(`${apiBase()}/api/plans`)
      .then(response => response.json())
      .then((json: PlansPayload & { payEnable?: { qr?: boolean; redeem?: boolean } }) => {
        if (!alive) return
        setData(json)
        if (json.payEnable) setPay({ qr: json.payEnable.qr !== false, redeem: json.payEnable.redeem !== false })
      })
      .catch(() => { if (alive) setData({ cards: [], plans: [], qrUrl: '', payWx: '', payAli: '', kefu: '' }) })
    void fetch(`${apiBase()}/api/config?p=web`)
      .then(response => response.json())
      .then((json: { payEnable?: { qr?: boolean; redeem?: boolean } }) => {
        if (alive && json?.payEnable) setPay({ qr: json.payEnable.qr !== false, redeem: json.payEnable.redeem !== false })
      })
      .catch(() => {})
    return () => { alive = false }
  }, [])

  const kefu = data?.kefu?.trim() || '客服'
  const current = account.account
  const cards = useMemo(() => (data?.cards?.length ? data.cards : data?.plans ?? []).filter(item => item.enabled !== false), [data])
  const mine = current?.card || cards.find(item => item.kind === 'free')
  const myKind = current?.cardKind || mine?.kind || 'free'
  const usable = !!current && !current.expired && current.status !== 'disabled'
  const accountName = current?.user?.trim() || '你的账号名'

  const isMine = (card: Card) => card.kind === myKind || (myKind === 'free' && card.kind === 'free')

  const submit = async () => {
    const value = code.trim()
    if (!value) { setError('卡密不能为空'); return }
    if (!current) { setError('账号还没就绪，稍后再试'); return }
    setBusy('card'); setError('')
    try {
      await activate(value)
      setCode('')
      await account.reload()
      onDone?.()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '兑换失败')
    } finally { setBusy('') }
  }

  const openSheet = (card: Card) => {
    const btn = buttonOf(card)
    if (btn.disabled) return
    setError('')
    setOrder({ busy: false, msg: '' })
    setChosen(card)
    setPayMode(pay.qr ? 'qr' : 'redeem')
    setPreview(null)
    const token = savedToken()
    if (!token) return
    void fetch(`${apiBase()}/api/card/preview?kind=${encodeURIComponent(card.kind)}&token=${encodeURIComponent(token)}`)
      .then(response => response.json())
      .then((json: { preview?: Preview; msg?: string }) => { if (json?.preview) setPreview(json.preview) })
      .catch(() => {})
  }

  const qrUrl = absUrl(data?.payWx || '') || absUrl(data?.payAli || '') || absUrl(data?.qrUrl || '')

  const rank: Record<string, number> = { free: 0, month: 1, year: 2, forever: 3 }
  const buttonOf = (card: Card) => {
    if (isMine(card)) {
      if (card.kind === 'free') return { label: '使用中', disabled: true }
      if (card.kind === 'forever') return { label: '已永久', disabled: true }
      return { label: '续费', disabled: false }
    }
    if ((rank[card.kind] || 0) > (rank[myKind] || 0)) return { label: '升级', disabled: false }
    return { label: '到期可选', disabled: true }
  }

  const submitOrder = async () => {
    if (!chosen || order.busy) return
    setOrder({ busy: true, msg: '' })
    setError('')
    try {
      const res = await createOrder(chosen.key)
      if (res.repeat) setOrder({ busy: false, msg: '这张卡的订单已经提交过了，等客服确认' })
      else setOrder({ busy: false, msg: '已提交，等客服确认后自动按天数开卡' })
    } catch (cause) {
      setOrder({ busy: false, msg: '' })
      setError(cause instanceof Error ? cause.message : '提交失败')
    }
  }

  const redeemRow = (
    <div className="mc-redeem__row">
      <input value={code} placeholder="输入卡密，如 XXXX-XXXX-XXXX-XXXX" autoCapitalize="characters"
        onChange={event => setCode(event.target.value.toUpperCase())}
        onKeyDown={event => { if (event.key === 'Enter') void submit() }} />
      <button type="button" className="mc-btn" disabled={busy === 'card'} onClick={() => void submit()}>{busy === 'card' ? '兑换中…' : '兑换'}</button>
    </div>
  )

  if (redeemOnly && showRedeem) {
    return <div className="mc">
      <div className="mc-redeem">
        <div className="mc-redeem__head"><b>卡密兑换</b><span>拿到卡密后填这里</span></div>
        {redeemRow}
        <button type="button" className="me-link" onClick={() => setShowRedeem(false)}>还没有卡？看看会员卡 ›</button>
        {error && <p className="me-error">{error}</p>}
      </div>
      {onClose && <div className="mc-foot"><button type="button" className="me-link" onClick={onClose}>收起</button></div>}
    </div>
  }

  return <div className="mc">
    {current && <div className="mc-now">
      当前 <b>{mine?.name || '免费卡'}</b>
      {current.expired ? <> · <b className="mc-now--warn">已到期</b></> : <> · <b>{daysLeftText(current)}</b></>}
    </div>}

    <div className="mc-grid">
      {cards.map(card => {
        const mineCard = isMine(card)
        const btn = buttonOf(card)
        const save = card.origPrice > 0 && card.origPrice > card.price ? card.origPrice - card.price : 0
        return <article key={card.key}
          className={`mc-card mc-card--${card.kind || 'month'}${mineCard ? ' is-current' : ''}`}
          data-buy={btn.disabled ? undefined : 'true'}
          role={btn.disabled ? undefined : 'button'}
          tabIndex={btn.disabled ? undefined : 0}
          onClick={() => openSheet(card)}
          onKeyDown={event => {
            if (btn.disabled) return
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openSheet(card) }
          }}>
          {card.badges?.length > 0 && <div className="mc-stickers">
            {card.badges.map((badge, index) => <span key={`${badge.text}-${index}`} className={`mc-sticker mc-sticker--${badge.style || 'flame'}`}>
              {badge.style === 'boom' || badge.style === 'flame' ? <i>HOT</i> : null}
              {badge.text}
            </span>)}
          </div>}
          <h3 className="mc-name">{card.name}{mineCard && <span className="mc-tag-current"><Star />当前卡</span>}</h3>
          <p className="mc-sub">{daysText(card)}</p>

          <div className="mc-price">
            {card.priceLabel ? <span className="mc-price__flag">{card.priceLabel}</span> : null}
            <b className="mc-price__now"><small>¥</small>{trimPrice(card.price)}</b>
            {card.origPrice > 0 && card.origPrice > card.price ? <s className="mc-price__was">¥{trimPrice(card.origPrice)}</s>
              : card.kind === 'free' ? <span className="mc-price__free">含 {card.days} 天试用</span> : null}
          </div>

          {(save > 0 || (card.promoDaysLeft || 0) > 0) && <div className="mc-offers">
            {save > 0 && <span className="mc-offer mc-offer--save">立省 ¥{trimPrice(save)}</span>}
            {(card.promoDaysLeft || 0) > 0 && <span className="mc-offer mc-offer--cd">活动还剩 <b>{card.promoDaysLeft}</b> 天</span>}
          </div>}

          {card.promo ? <div className="mc-promo">{card.promo}</div> : null}

          <div className="mc-seat">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><rect x="2.5" y="4.5" width="19" height="12.5" rx="2" /><path d="M8 21h8" /></svg>
            <span>最多同时登录</span><b>{card.seats} 台</b>
          </div>

          <div className="mc-ends"><span className="mc-ends-l">可用端</span>
            {PLATS.map(key => {
              // 按卡种置灰（产品定稿）：免费/月卡仅安卓+TV，年卡/永久全端；后台 platforms 字段不再决定亮灭
              const on = cardPlatformAvailable(card.kind, key)
              return <span key={key} className={`mc-pill${on ? '' : ' off'}`} aria-disabled={!on}>{PLAT_LABEL[key]}</span>
            })}
          </div>

          {card.perks?.length > 0 && <ul className="mc-perks">
            {card.perks.map(perk => <li key={perk}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden><path d="M5 12.5l4 4L19 7" /></svg>
              {perk}
            </li>)}
          </ul>}

          <button type="button" className={`mc-btn${btn.disabled ? ' mc-btn--ghost' : ''}`} disabled={btn.disabled}
            onClick={event => { event.stopPropagation(); openSheet(card) }}>{btn.label}</button>
        </article>
      })}
    </div>

    {!usable && <p className="mc-note">免费卡到期后，升级任意一张卡就能继续看全部片库。</p>}

    {chosen && <div className="mc-sheet" role="dialog" aria-label={`${isMine(chosen) ? '续费' : '升级'} ${chosen.name}`} onClick={() => setChosen(null)}>
      <div className="mc-sheet__card" onClick={event => event.stopPropagation()}>
        <header>
          <b>{isMine(chosen) ? '续费' : '升级'} {chosen.name}</b>
          <button type="button" className="me-link" onClick={() => setChosen(null)}>关闭</button>
        </header>
        <p className="mc-sheet__sum">
          {trimPrice(chosen.price) === '0' ? '免费' : `¥${trimPrice(chosen.price)}`} · {daysText(chosen)}
        </p>
        {preview && chosen.kind !== 'forever' && <p className="mc-sheet__calc">
          {preview.mode === 'renew'
            ? <>续费 {preview.totalDays} 天，到期 {formatDay(preview.endAt)}</>
            : <>{cardTitle(chosen)} {preview.days} 天{preview.bonus > 0 ? ` + 赠送 ${preview.bonus} 天` : ''}
              {preview.carryDays > 0 ? ` + ${cardTitleOf(preview.fromKind)}剩余 ${preview.leftBefore} 天${preview.leftBefore > preview.carryDays ? `（${preview.carryDays} 天并入）` : ''}` : ''}
              {' = '}<b>{preview.totalDays} 天</b>，到期 {formatDay(preview.endAt)}</>}
        </p>}
        {preview && chosen.kind === 'forever' && <p className="mc-sheet__calc">
          升级后永久有效{preview.leftBefore > 0 ? `，${cardTitleOf(preview.fromKind)}剩余 ${preview.leftBefore} 天不再计算` : ''}
        </p>}

        {pay.qr && payMode === 'qr' && <div className="mc-pay">
          {qrUrl ? <img src={qrUrl} alt="收款码" /> : <p className="mc-pay__note">收款码还没配，找客服要</p>}
          <p className="mc-pay__note">付完点「我已付款」，把截图和账号名「{accountName}」发给「{kefu}」。</p>
          <div className="mc-pay__acts">
            <button type="button" className="mc-btn" disabled={order.busy} onClick={() => void submitOrder()}>
              {order.busy ? '提交中…' : '我已付款'}
            </button>
            {pay.redeem && <button type="button" className="mc-pay__switch" onClick={() => setPayMode('redeem')}>有卡密？去激活</button>}
          </div>
        </div>}

        {pay.redeem && payMode === 'redeem' && <div className="mc-redeem">
          {pay.qr && <button type="button" className="mc-pay__switch" onClick={() => setPayMode('qr')}>返回扫码</button>}
          {redeemRow}
        </div>}

        {!pay.qr && !pay.redeem && <p className="mc-pay__note">在线升级暂未开放，需要升级请联系「{kefu}」。</p>}

        {order.msg && <p className="mc-pay__done">{order.msg}</p>}
        {error && <p className="me-error">{error}</p>}
      </div>
    </div>}

    {onClose && <div className="mc-foot"><button type="button" className="me-link" onClick={onClose}>收起</button></div>}
  </div>
}

function Star() {
  return <svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M12 2.6l2.5 6.2 6.6 1-4.8 4.4 1.3 6.5L12 17.4 6.4 20.7l1.3-6.5L2.9 9.8l6.6-1z" /></svg>
}
