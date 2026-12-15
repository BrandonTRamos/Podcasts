import { useState, type FormEvent } from 'react'
import { FirstLogin } from './FirstLogin'
import { PasswordRecovery } from './PasswordRecovery'
import type { AuthService, PasswordSetup, User } from './services'

export function SignInScreen({
  auth,
  isOnline,
  onSignedIn,
}: {
  auth: AuthService
  isOnline(): boolean
  onSignedIn: (user: User) => void
}) {
  const [setup, setSetup] = useState<PasswordSetup>()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [recovery, setRecovery] = useState<{ message?: string }>()
  const [reset, setReset] = useState(false)
  const [busy, setBusy] = useState(false)

  function recover(message?: string) {
    setPassword('')
    setError(null)
    setReset(false)
    setRecovery({ message })
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    if (!isOnline()) return setError('Connect to the internet to sign in.')
    setReset(false)
    setBusy(true)
    setError(null)
    try {
      const result = await auth.signIn(email, password)
      setPassword('')
      if (result.ok) onSignedIn(result.user)
      else if (result.step === 'resetPassword') recover(result.message)
      else if (result.step === 'newPassword') setSetup(result)
      else setError(result.message)
    } finally {
      setBusy(false)
    }
  }

  if (setup) return (
    <FirstLogin isOnline={isOnline} setup={setup} email={email} onSignedIn={onSignedIn} onExit={(message) => {
      setSetup(undefined)
      setError(message ?? null)
    }} />
  )
  if (recovery) {
    return (
      <PasswordRecovery
        auth={auth}
        isOnline={isOnline}
        initialEmail={email}
        message={recovery.message}
        onCancel={() => setRecovery(undefined)}
        onReset={(address) => {
          setEmail(address)
          setReset(true)
          setRecovery(undefined)
        }}
      />
    )
  }

  return (
    <main className="sign-in">
      <h1>Sign in to TinCan</h1>
      {reset && <p role="status">Password reset. Sign in with your new password.</p>}
      <form onSubmit={handleSubmit}>
        <label>
          Email
          <input
            type="email"
            autoComplete="username"
            disabled={busy}
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
        <label>
          Password
          <input
            type="password"
            autoComplete="current-password"
            disabled={busy}
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {busy && <p role="status">Signing in…</p>}
        {error && <p role="alert">{error}</p>}
        <button type="submit" className="primary" disabled={busy}>
          Sign in
        </button>
        <button type="button" disabled={busy} onClick={() => recover()}>
          Forgot password?
        </button>
      </form>
    </main>
  )
}
