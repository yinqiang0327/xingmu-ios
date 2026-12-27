import type { ChangeEvent } from 'react'

/**
 * 账号输入框：前面那块「星幕」是固定的，只读，用户不用自己打，也打不了；
 * 框内只填账号本体，前缀由调用方在提交时拼上（纯数字账号原样提交，服务端两种都认）。
 * 输入区不放任何格式说明，格式统一用 placeholder 表达。
 */
export function AccountField({ value, onChange, autoFocus, placeholder }: {
  value: string
  onChange: (value: string) => void
  autoFocus?: boolean
  placeholder?: string
}) {
  return <div className="acc-field">
    <span className="acc-field__prefix" aria-hidden="true">星幕</span>
    <input
      className="acc-field__input"
      value={value}
      autoComplete="username"
      spellCheck={false}
      placeholder={placeholder ?? '请输入账号'}
      onChange={(event: ChangeEvent<HTMLInputElement>) => onChange(event.target.value.trim())}
      {...(autoFocus ? { autoFocus: true } : {})}
    />
  </div>
}