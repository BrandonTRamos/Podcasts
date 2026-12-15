import { useState, type FormEvent } from 'react'
import { PasswordRecovery } from './PasswordRecovery'
import type { AuthService, User } from './services'

export function SignInScreen({
  auth,
  isOnline,
  onSignedIn,
}: {
  auth: AuthService
  isOnline(): boolean
  onSignedIn: (user: User) => void
}) {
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
    setReset(false)
    setBusy(true)
    setError(null)
    try {
      const result = await auth.signIn(email, password)
      if (result.ok) onSignedIn(result.user)
      else if (result.step === 'resetPassword') recover(result.message)
      else setError(result.message)
    } finally {
      setBusy(false)
    }
  }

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
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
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
