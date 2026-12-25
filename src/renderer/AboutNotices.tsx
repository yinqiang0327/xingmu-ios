// 「关于」里的说明文档：只剩「第三方片源说明」一条，和 TV 一样由后台 about.sourceNotice 开关控制。
// 打开设置页时实时问一次后端（不吃缓存），后台一关就整行消失。
import { memo, useEffect, useState, type ReactNode } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import sourceNotice from '../../resources/third-party-sources.txt?raw'
import { t } from '../contract/copy'
import { extra } from '../copy.extra'
import { apiBase } from './account'
import { useBackHandler } from './router'

function useSourceNoticeOn(): boolean {
  const [on, setOn] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 4000)
    fetch(`${apiBase()}/api/config?p=web&t=${Date.now()}`, { signal: controller.signal, cache: 'no-store' })
      .then(response => (response.ok ? response.json() as Promise<Record<string, unknown>> : null))
      .then(body => { if (body) setOn(body.aboutSourceNotice === true) })
      .catch(() => { /* 后端不通就不显示，和 TV 默认关一致 */ })
      .finally(() => clearTimeout(timer))
    return () => { clearTimeout(timer); controller.abort() }
  }, [])
  return on
}

function AboutDocument({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  useBackHandler(open, () => setOpen(false))

  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <div className="setrow">
      <span className="setrow__label">{title}</span>
      <Dialog.Trigger className="btn btn--sm" aria-label={title}>{extra.viewDocument}</Dialog.Trigger>
    </div>
    <Dialog.Portal>
      <Dialog.Backdrop className="dialog-backdrop" />
      <Dialog.Viewport className="dialog-viewport dialog-shell">
        <Dialog.Popup className="dialog about-document">
          <header className="about-document__head">
            <Dialog.Title className="dialog__title">{title}</Dialog.Title>
            <Dialog.Close className="btn btn--sm">{t.action.close}</Dialog.Close>
          </header>
          <div className="about-document__body" tabIndex={0}>{children}</div>
        </Dialog.Popup>
      </Dialog.Viewport>
    </Dialog.Portal>
  </Dialog.Root>
}

export const AboutNotices = memo(function AboutNotices() {
  const noticeOn = useSourceNoticeOn()
  if (!noticeOn) return null
  return <AboutDocument title={extra.sourceNoticeTitle}>
    {sourceNotice.trim().split(/\r?\n\r?\n/).map(paragraph => <p key={paragraph}>{paragraph}</p>)}
  </AboutDocument>
})