import type { ChangeEvent } from 'react'

/**
 * 账号输入框：前面那块「星幕」是固定的，只读，用户不用自己打，也打不了；
 * 新账号是「星幕」+8 位，只需要填后面那 8 位；老的 6 位纯数字号也照这里填数字，
 * 提交时由调用方拼上「星幕」前缀（纯数字则原样提交，服务端两种都认）。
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
      placeholder={placeholder ?? '只填「星幕」后面那 8 位，例如 kqfgqhfg'}
      onChange={(event: ChangeEvent<HTMLInputElement>) => onChange(event.target.value.trim())}
      {...(autoFocus ? { autoFocus: true } : {})}
    />
  </div>
}