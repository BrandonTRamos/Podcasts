import { useState, type FormEvent } from 'react'
import type { AuthService, User } from './services'

export function SignInScreen({ auth, onSignedIn }: { auth: AuthService; onSignedIn: (user: User) => void }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [choosing, setChoosing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const result = choosing && auth.confirmPassword
        ? await auth.confirmPassword(email, password)
        : await auth.signIn(email, password)
      setPassword('')
      if (result.ok) onSignedIn(result.user)
      else {
        setChoosing(!!result.newPassword)
        setError(result.message)
      }
    } catch {
      setChoosing(false)
      setPassword('')
      setError('Sign-in failed. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="sign-in">
      <h1>{choosing ? 'Choose a password' : 'Sign in to TinCan'}</h1>
      <form onSubmit={handleSubmit}>
        <label>
          Email
          <input type="email" autoComplete="username" required disabled={busy || choosing} value={email}
            onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          {choosing ? 'New password' : 'Password'}
          <input key={String(choosing)} type="password" autoComplete={choosing ? 'new-password' : 'current-password'}
            required disabled={busy} value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <p role="alert">{error}</p>}
        <button type="submit" className="primary" disabled={busy}>
          {choosing ? 'Set password and sign in' : 'Sign in'}
        </button>
        {choosing && <button type="button" disabled={busy} onClick={() => {
          setPassword('')
          setChoosing(false)
          setError(null)
        }}>Start over</button>}
      </form>
    </main>
  )
}
