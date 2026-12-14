import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Library, Phone } from './iphoneAssembly'
import type { StoredSession, User } from './services'
import { SignedInApp, type View } from './SignedInApp'
import { SignInScreen } from './SignInScreen'
import { dismissSplash } from './splash'
import { useTheme } from './theme'

type Session =
  | { status: 'loading' } | { status: 'signedOut' } | { status: 'unknown' }
  | { status: 'blocked'; retry: () => void; logout: boolean }
  | { status: 'active' | 'expired'; library: Library; resume?: View }

export function App({ services }: { services: Phone }) {
  const { auth, device } = services
  const [session, setSession] = useState<Session>({ status: 'loading' })
  const [theme, chooseTheme] = useTheme(device.storage)
  const currentView = useRef<View>(null)
  const attempt = useRef(0)
  const leaving = useRef(false)

  const leave = useCallback(async function leave(forget?: string) {
    if (leaving.current) return false
    leaving.current = true
    const id = ++attempt.current
    setSession({ status: 'loading' })
    try {
      await services.close(forget)
      if (attempt.current === id) setSession({ status: 'signedOut' })
      return true
    } catch {
      if (attempt.current === id) setSession({ status: 'blocked', logout: !!forget, retry: () => void leave(forget) })
      return false
    } finally {
      leaving.current = false
    }
  }, [services])

  const check = useCallback(async function check(previous?: Library, signedIn?: User) {
    const id = ++attempt.current
    const current = () => id === attempt.current
    try {
      if (!previous && !signedIn) {
        const pending = await services.pending()
        if (!current()) return
        if (pending) return void leave(pending)
      }
      const result: StoredSession = signedIn ? { status: 'signedIn', user: signedIn }
        : await auth.storedSession().catch(() => ({ status: 'unconfirmed' as const }))
      if (!current()) return
      if (result.status === 'signedOut') {
        if (!previous) return void leave()
        await previous.expire()
        if (current()) setSession({ status: 'expired', library: previous })
        return
      }
      const user = result.status === 'signedIn' ? result.user : services.offlineUser()
      if (!user?.id.trim()) {
        await services.lock()
        if (current()) setSession({ status: 'unknown' })
        return
      }
      const verified = result.status === 'signedIn'
      if (previous?.user.id === user.id && previous.verified === verified) return
      const resume = previous?.user.id === user.id ? currentView.current ?? undefined : undefined
      setSession({ status: 'loading' })
      if (previous && previous.user.id !== user.id) {
        await services.close()
        if (!current()) return
      }
      const library = await services.open(user, verified)
      if (current()) setSession({ status: 'active', library, resume })
    } catch {
      if (!current()) return
      await services.lock().catch(() => {})
      if (current()) setSession({ status: 'blocked', logout: false, retry: () => void check() })
    }
  }, [services, auth, leave])

  useEffect(() => {
    let attached = true
    queueMicrotask(() => { if (attached) void check() })
    const invalidate = () => { ++attempt.current }
    return () => { attached = false; invalidate(); services.dispose() }
  }, [services, check])

  useEffect(() => {
    if (session.status !== 'unknown' && session.status !== 'active') return
    let checking = false
    let closed = false
    const retry = () => {
      if (closed || checking || leaving.current || !device.isOnline() || document.visibilityState === 'hidden') return
      checking = true
      void check(session.status === 'active' ? session.library : undefined).finally(() => { checking = false })
    }
    const stop = device.watchConnectivity(retry)
    document.addEventListener('visibilitychange', retry)
    return () => {
      closed = true
      stop()
      document.removeEventListener('visibilitychange', retry)
    }
  }, [session, device, check])

  useLayoutEffect(() => {
    if (session.status !== 'loading') dismissSplash()
  }, [session])

  if (session.status === 'blocked' || session.status === 'unknown') {
    return (
      <main className="sign-in">
        <p role="alert">{session.status === 'unknown' ? 'Couldn’t verify your account. Unlock your phone and try again.'
          : session.logout ? 'Couldn’t sign out. Retry before switching accounts.'
          : 'Couldn’t open TinCan safely. Check your connection and try again.'}</p>
        <button type="button" onClick={session.status === 'unknown' ? () => void check() : session.retry}>Retry</button>
      </main>
    )
  }
  if (session.status === 'signedOut') {
    return <SignInScreen auth={auth} onSignedIn={user => void check(undefined, user)} />
  }
  if (!('library' in session)) return null
  const { library } = session
  return (
    <SignedInApp
      key={library.generation}
      currentView={currentView}
      resume={session.resume}
      email={library.user.email}
      books={session.status === 'expired' || !library.original ? undefined : library.books}
      data={library.data}
      player={library.player}
      device={library.device}
      downloads={library.downloads}
      sessionExpired={session.status === 'expired'}
      onSignIn={() => void leave()}
      theme={theme}
      onChooseTheme={chooseTheme}
      onSignOut={() => leave(library.user.id)}
    />
  )
}
