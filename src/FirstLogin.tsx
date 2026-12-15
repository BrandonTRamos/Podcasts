import { useEffect, useRef, useState, type FormEvent } from 'react'
import { NewPasswordFields } from './NewPasswordFields'
import { readNewPassword } from './newPassword'
import type { PasswordSetup, User } from './services'

export function FirstLogin({ setup, email, isOnline, onSignedIn, onExit }: {
  setup: PasswordSetup
  email: string
  onSignedIn(user: User): void
  isOnline(): boolean
  onExit(message?: string): void
}) {
  const [progress, setProgress] = useState<'submitting' | 'saving'>()
  const busy = !!progress
  const [error, setError] = useState<string>()

  const state = useRef<'open' | 'cancelled' | 'saving'>('open')
  useEffect(() => {
    state.current = 'open'
    return () => { state.current = 'cancelled' }
  }, [])

  function cancel() {
    if (state.current !== 'open') return
    state.current = 'cancelled'
    onExit(busy ? 'Your password may have changed. Try signing in with your new password.' : undefined)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const fields = readNewPassword(new FormData(form))
    if ('error' in fields) return setError(fields.error)
    if (!isOnline()) return setError('Connect to the internet to set your password.')
    setError(undefined)
    setProgress('submitting')
    const result = await setup.confirm(fields.password, () => {
      if (state.current !== 'open') return false
      state.current = 'saving'
      form.reset()
      setProgress('saving')
      return true
    })
    if (state.current === 'cancelled') return
    setProgress(undefined)
    if (result.ok) onSignedIn(result.user)
    else if (result.retry) setError(result.message)
    else onExit(result.message)
  }

  return (
    <main className="sign-in">
      <h1>{setup.message}</h1>
      <form onSubmit={submit}>
        <label>
          Email
          <input type="email" autoComplete="username" readOnly value={email} />
        </label>
        <NewPasswordFields disabled={busy} />
        <p role="status">
          {progress === 'submitting' && 'Setting password…'}
          {progress === 'saving' && 'Password set. Signing in…'}
        </p>
        {error && <p role="alert">{error}</p>}
        <button className="primary" type="submit" disabled={busy}>Set password</button>
        <button type="button" onClick={cancel} disabled={progress === 'saving'}>Cancel</button>
      </form>
    </main>
  )
}
