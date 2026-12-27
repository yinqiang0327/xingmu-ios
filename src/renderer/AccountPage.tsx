// 「我的账号」：照 TV AccountScreen 的四张卡——账号与会员 / 设备 / 安全（改密码）/ 订单。
// TV 是横屏三小卡+整宽订单；手机竖屏改成「账号整宽 → 设备·安全两列 → 订单整宽」，内容一致。
import { useEffect, useState } from 'react'
import { back, go } from './router'
import { dataAttr, Icon } from './components'
import { changePassword, daysLeftText, expireText, listOrders, requestLoginCode, useAccount, type Order } from './account'
import { useConfirm, useUser } from './state'
import { useDeviceLayout } from './device'
import { AccountName } from './brand/AccountName'
import { useAuth } from './AuthGate'

function fmtTime(at?: number): string {
  if (!at) return '—'
  const date = new Date(at)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function deviceLabel(platform: string): string {
  if (platform === 'android' || platform === 'ios') return '手机'
  if (platform === 'darwin') return 'Mac'
  return '电脑'
}

/** 设备行用：优先型号，其次按设备码前缀猜端（web- / TV 型号 / 手机壳） */
function deviceLabelFromId(deviceId: string, model?: string): string {
  const m = String(model || '').trim()
  if (m) return m
  const id = String(deviceId || '')
  if (id.startsWith('web-')) return '网页 / 电脑端'
  return '设备'
}

/** 最后活跃：今天只给时间，超过一天给「N 天前」 */
function lastSeenText(at: number): string {
  const diff = Date.now() - at
  if (diff < 60 * 60 * 1000) return Math.max(1, Math.round(diff / 60000)) + ' 分钟前'
  if (diff < 24 * 60 * 60 * 1000) return Math.round(diff / 3600000) + ' 小时前'
  return Math.round(diff / 86400000) + ' 天前'
}

export function AccountPage() {
  const account = useAccount()
  const auth = useAuth()
  const current = account.account
  const { state } = useUser()
  const confirm = useConfirm()
  const formFactor = useDeviceLayout(window.panda?.app.platform ?? 'win32')
  const deviceKicked = auth.gateState === 'kicked' || auth.gateState === 'device'
  const [orders, setOrders] = useState<Order[] | null>(null)
  const [ordersError, setOrdersError] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [passBusy, setPassBusy] = useState(false)
  const [passMsg, setPassMsg] = useState('')
  const [passErr, setPassErr] = useState('')
  const [codeBusy, setCodeBusy] = useState(false)
  const [loginCode, setLoginCode] = useState('')
  const [codeErr, setCodeErr] = useState('')

  useEffect(() => {
    if (!current) return
    let dead = false
    listOrders()
      .then(list => { if (!dead) { setOrders(list); setOrdersError('') } })
      .catch((cause: unknown) => { if (!dead) setOrdersError(cause instanceof Error ? cause.message : '订单读取失败') })
    return () => { dead = true }
  }, [current?.id])

  const submitPass = async () => {
    setPassMsg(''); setPassErr('')
    if (next.length < 6 || next.length > 20) { setPassErr('密码要 6-20 位'); return }
    if (next !== again) { setPassErr('两次输入不一致'); return }
    if (!await confirm({ title: '确认修改密码？', desc: '改完之后，其他设备上的旧密码就登不上了，要用新密码或「生成登录码」给的 6 位数字登录。', confirm: '确认修改' })) return
    setPassBusy(true)
    try {
      await changePassword(next)
      setNext(''); setAgain('')
      setPassMsg('密码已修改，下次登录用新密码')
    } catch (cause) {
      setPassErr(cause instanceof Error ? cause.message : '修改失败')
    } finally { setPassBusy(false) }
  }

  const makeLoginCode = async () => {
    setCodeBusy(true); setCodeErr(''); setLoginCode('')
    try {
      const res = await requestLoginCode()
      setLoginCode(res.code)
    } catch (cause) {
      setCodeErr(cause instanceof Error ? cause.message : '生成失败，稍后再试')
    } finally { setCodeBusy(false) }
  }

  if (account.phase === 'guest' || !current) {
    return <main className="page account">
      <header className="page__head"><button type="button" className="me-link" onClick={() => back()}>‹ 返回</button><h1 className="page__title">我的账号</h1></header>
      <section className="acc-card"><p className="acc-line">还没登录，回「我的」登录后这里才有账号信息。</p>
        <button type="button" className="me-btn" onClick={() => go('/me')}>去登录</button></section>
    </main>
  }

  const seats = current.seats || current.maxDevices || current.card?.seats || 1
  const platform = window.panda?.app.platform ?? ''
  const deviceTail = (current.deviceId || '').slice(-6) || '——'
  const deviceId = current.deviceId || ''
  const devList = (current.devices ?? []).slice(0, 12)
  const list = orders ?? []
  const shown = list.slice(0, 1)

  return <main className="page account">
    {formFactor !== 'tablet' && <header className="page__head">
      <button type="button" className="me-link" onClick={() => back()}>‹ 返回</button>
      <h1 className="page__title">我的账号</h1>
    </header>}

    <section className="acc-card">
      <div className="acc-card__head">
        <b>账号与会员</b>
        <span className="acc-card__sub">身份 · 到期 · 续费</span>
      </div>
      <div className="acc-name">
        <b><AccountName value={current.nickname || current.user} /></b>
        {current.status === 'active' && !current.expired && <span className="me-svip">{current.permanent ? '永久 SVIP' : 'SVIP'}</span>}
        {current.status === 'disabled' && <span className="me-svip me-svip--off">已停用</span>}
      </div>
      <p className="acc-big">{current.permanent ? '永久有效' : (current.expired ? '会员已到期' : daysLeftText(current))}</p>
      <p className="acc-line">{current.card?.name || '免费卡'} · {expireText(current)}</p>
      <p className="acc-line">登录账号 <b className="acc-mono"><AccountName value={current.user} /></b> · 收藏 {state.favorites.length} · 历史 {state.history.length}</p>
      {!(current.permanent) && <button type="button" className="me-upgrade acc-upgrade" onClick={() => go('/me')}>
        升级 / 续费
        <svg className="me-upgrade__arrow" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m9 18 6-6-6-6" /></svg>
      </button>}
    </section>

    <div className="acc-pair">
      <section className="acc-card">
        <div className="acc-card__head"><b>设备</b><span className="acc-card__sub">席位 {seats} 台</span></div>
        <div className="acc-device" data-kicked={dataAttr(deviceKicked)}>
          <span className={`acc-device__dot${deviceKicked ? ' acc-device__dot--off' : ''}`} aria-hidden="true" />
          <div>
            <b>本机 · {deviceLabel(platform)}</b>
            <p className="acc-line">设备尾号 <span className="acc-mono">{deviceTail}</span></p>
          </div>
        </div>
        {deviceKicked && <div className="acc-device__kick" role="alert">
          <div>
            <b>{auth.gateState === 'kicked'
              ? '这台设备已被顶，需重新登录'
              : '这台设备已绑定其它账号，需重新登录'}</b>
            <p className="acc-line">
              {auth.gateState === 'kicked'
                ? '账号刚在另一台设备登录，点「重新登录」拿回这台；另一台会掉线。'
                : '一个设备只能绑一个账号，要换号请重新登录（需登录码）。'}
            </p>
          </div>
          <button type="button" className="me-btn acc-device__relogin" onClick={() => auth.openPanel('login')}>重新登录</button>
        </div>}
        <div className="acc-card__head" style={{ marginTop: 12 }}>
          <b>登录中的设备</b>
          <span className="acc-card__sub">已用 {devList.length}/{seats} 席</span>
        </div>
        <ul className="acc-devlist">
          {devList.length === 0 && <li className="acc-line acc-hint">还没有记录到设备。</li>}
          {devList.map(item => {
            const seen = Number(item.lastSeen) || 0
            const online = seen > 0 && Date.now() - seen < 5 * 60 * 1000
            return <li key={item.deviceId} className="acc-devrow" data-self={dataAttr(item.deviceId === deviceId)}>
              <span className={`acc-device__dot${online ? '' : ' acc-device__dot--off'}`} aria-hidden="true" />
              <div>
                <b>{item.deviceId === deviceId ? '本机' : '其他设备'} · {deviceLabelFromId(item.deviceId, item.model)}</b>
                <p className="acc-line">
                  尾号 <span className="acc-mono">{String(item.deviceId).slice(-4).toUpperCase()}</span>
                  {seen > 0 && ` · ${online ? '在线' : '最后活跃 ' + lastSeenText(seen)}`}
                </p>
              </div>
            </li>
          })}
        </ul>
        <p className="acc-line acc-hint">同一张卡可登录 {seats} 台，同时在播也是 {seats} 路；席位满了直接登就会顶掉最久没用的那台，不需要在这里下线设备。</p>
      </section>

      <section className="acc-card">
        <div className="acc-card__head"><b>安全</b><span className="acc-card__sub">修改密码</span></div>
        <label className="me-field"><span>新密码</span><input type="password" value={next} autoComplete="new-password" onChange={event => setNext(event.target.value)} placeholder="6-20 位" /></label>
        <label className="me-field"><span>再输一次</span><input type="password" value={again} autoComplete="new-password" onChange={event => setAgain(event.target.value)} /></label>
        <button type="button" className="me-btn" disabled={passBusy} onClick={() => void submitPass()}>{passBusy ? '保存中…' : '保存新密码'}</button>
        {passErr && <p className="me-form__error">{passErr}</p>}
        {passMsg && <p className="acc-line acc-ok">{passMsg}</p>}
        <p className="acc-line acc-hint">忘记密码的话请找客服「小星」哟～</p>
        <div className="acc-card__head" style={{ marginTop: 14 }}><b>换个设备登录</b><span className="acc-card__sub">一次性登录码</span></div>
        <p className="acc-line acc-hint">新设备第一次登录这个账号时，服务器会要一个登录码。点下面生成，5 分钟内有效、只能用一次。</p>
        <button type="button" className="me-btn" disabled={codeBusy} onClick={() => void makeLoginCode()}>{codeBusy ? '生成中…' : '生成登录码'}</button>
        {loginCode && <p className="acc-line acc-code">{loginCode}</p>}
        {codeErr && <p className="me-form__error">{codeErr}</p>}
      </section>
    </div>

    <section className="acc-card">
      <div className="acc-card__head">
        <b>订单</b>
        <span className="acc-card__sub">{orders == null ? '读取中…' : `${list.length} 笔`}</span>
      </div>
      {ordersError && <p className="me-form__error">{ordersError}</p>}
      {orders == null && !ordersError && <p className="acc-line">读取中…</p>}
      {orders != null && !list.length && <p className="acc-line acc-hint">暂无订单</p>}
      {shown.map(order => <div className="acc-order" key={order.id}>
        <div>
          <b>{order.planName || order.plan}</b>
          <p className="acc-line">{fmtTime(order.createdAt)} · {order.id}</p>
        </div>
        <div className="acc-order__right">
          {order.price > 0 ? <b>¥{order.price}</b> : <b>{order.pay === 'card' ? '卡密' : '—'}</b>}
          <span className={order.status === 'done' ? 'acc-tag acc-tag--ok' : 'acc-tag'}>{order.status === 'done' ? '已开通' : '待开通'}</span>
        </div>
      </div>)}
      {list.length > 0 && <button type="button" className="me-link acc-more" onClick={() => go('/me/orders')}>
        查看全部 {list.length} 笔 <Icon name="chevron-right" size="sm" />
      </button>}
    </section>
  </main>
}