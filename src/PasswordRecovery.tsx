import { useRef, useState, type FormEvent, type MouseEvent } from 'react'
import { NewPasswordFields } from './NewPasswordFields'
import { readNewPassword } from './newPassword'
import type { AuthService } from './services'

// Amplify may only report the rejected retry after a successful reset.
const checkReset = 'If the connection dropped, the reset may have worked. Try signing in with your new password.'

const resetErrors = {
  expired: `The code expired. Request a new code. ${checkReset}`,
  limited: 'Too many attempts. Wait a while before trying again.',
  unavailable: 'TinCan couldn’t confirm the request. Check your inbox and connection before trying again.',
  offline: 'Connect to the internet to reset your password.',
  incorrect: `Check the code and try again. ${checkReset}`,
  rejected: 'Choose a different new password that meets the requirements.',
  uncertain: 'TinCan couldn’t confirm the reset. Try signing in with your new password or request another code.',
}

export function PasswordRecovery({ auth, isOnline, initialEmail, message, onCancel, onReset }: {
  auth: AuthService
  isOnline(): boolean
  initialEmail: string
  message?: string
  onCancel(): void
  onReset(email: string): void
}) {
  const [email, setEmail] = useState(initialEmail)
  const [enteringCode, setEnteringCode] = useState(false)
  const [error, setError] = useState<string>()
  const [progress, setProgress] = useState<string>()
  const busy = !!progress
  const code = useRef<HTMLInputElement>(null)

  function changeEmail() {
    setError(undefined)
    setProgress(undefined)
    setEnteringCode(false)
  }

  async function request(event: FormEvent<HTMLFormElement> | MouseEvent<HTMLButtonElement>) {
    event.preventDefault()
    const form = event.currentTarget.closest('form')
    if (busy) return
    if (!isOnline()) return setError(resetErrors.offline)
    if (code.current) code.current.value = ''
    setError(undefined)
    setProgress('Requesting code…')
    const result = await auth.requestResetCode(email)
    // Changing email replaces the keyed form, even if the address stays the same.
    if (!form?.isConnected) return
    setProgress(undefined)
    if (result === 'reset') return onReset(email)
    // A lost reply can still leave a usable code in Mail.
    if (result !== 'limited') setEnteringCode(true)
    if (result !== 'code') setError(resetErrors[result])
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const fields = new FormData(form)
    const next = readNewPassword(fields)
    if (next.error) return setError(next.error)
    if (!isOnline()) return setError(resetErrors.offline)
    setError(undefined)
    setProgress('Resetting password…')
    const result = await auth.confirmReset(email, String(fields.get('code')), next.password)
    if (!form.isConnected) return
    setProgress(undefined)
    if (result === 'reset') onReset(email)
    else setError(resetErrors[result])
  }

  return (
    <main className="sign-in">
      <h1>Reset password</h1>
      <p role="status">{progress ?? (enteringCode ? 'If this email can receive a code, check your inbox.' : message)}</p>
      {enteringCode ? (
        <form key="confirm" onSubmit={confirm}>
          <input type="hidden" name="username" autoComplete="username" value={email} />
          <label>
            Email code
            <input ref={code} type="text" name="code" inputMode="numeric" autoComplete="one-time-code" required disabled={busy} />
          </label>
          <NewPasswordFields disabled={busy} />
          {error && <p role="alert">{error}</p>}
          <button type="submit" className="primary" disabled={busy}>Reset password</button>
          <button type="button" onClick={request} disabled={busy}>Resend code</button>
          <button type="button" onClick={changeEmail}>Change email</button>
          <p className="settings-hint">
            Check spam if the code is missing. If you can’t access your inbox or have a pending invitation,
            contact the administrator.
          </p>
        </form>
      ) : (
        <form key="request" onSubmit={request}>
          <label>
            Email
            <input
              type="email"
              autoComplete="username"
              required
              disabled={busy}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          {error && <p role="alert">{error}</p>}
          <button className="primary" type="submit" disabled={busy}>Send code</button>
        </form>
      )}
      <button type="button" className="outline" onClick={onCancel}>Cancel</button>
    </main>
  )
}
