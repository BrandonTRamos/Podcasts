import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { forgetLibrary, withLocalCopy } from './localCopy'
import type { Services, StoredSession } from './services'
import { SignedInApp } from './SignedInApp'
import { SignInScreen } from './SignInScreen'
import { dismissSplash } from './splash'
import { THEME_KEY, useTheme } from './theme'

type Session =
  | { status: 'loading' }
  | { status: 'clearingBooks'; keepPodcasts?: boolean }
  | { status: 'clearFailed' }
  | { status: 'signedOut' }
  | { status: 'signedIn' }
  /**
   * Expired, with no network to renew it. The app opens on what this device
   * holds, as local playback never needs a session, and checks again once online.
   */
  | { status: 'unconfirmed' }
  /** Found expired for good once back online. The app stays open, asking the listener to sign in again. */
  | { status: 'expired' }

export function App({ services }: { services: Services }) {
  const { auth, device, player, books } = services
  const [session, setSession] = useState<Session>({ status: 'loading' })
  const [theme, chooseTheme] = useTheme(device.storage)
  const data = useMemo(() => withLocalCopy(services.data, device), [services.data, device])

  useEffect(() => {
    let cancelled = false
    auth
      .storedSession()
      .catch((): StoredSession => ({ status: 'unconfirmed' }))
      .then((stored) => {
        if (!cancelled) setSession({ status: stored.status === 'signedOut' ? 'clearingBooks' : stored.status })
      })
    return () => {
      cancelled = true
    }
  }, [auth])

  // The native player and shelf can survive this page. A new sign-in must
  // wait for both to be cleared, even after a restart halfway through logout.
  useEffect(() => {
    if (session.status !== 'clearingBooks') return
    let cancelled = false
    if (player.getState().book) player.stop()
    void books.disconnect().then(
      () => { if (!cancelled) setSession({ status: session.keepPodcasts ? 'expired' : 'signedOut' }) },
      () => { if (!cancelled) setSession({ status: 'clearFailed' }) },
    )
    return () => { cancelled = true }
  }, [books, player, session])

  // Once the network is back, renew the session, or find it can't be. Also
  // on returning to the foreground, as the browser can think it online when
  // nothing is reachable (a captive network), and so never say it came back.
  useEffect(() => {
    if (session.status !== 'unconfirmed') return
    let cancelled = false
    let checking = false
    const check = () => {
      if (cancelled || checking || !device.isOnline() || document.visibilityState === 'hidden') return
      checking = true
      auth
        .storedSession()
        .catch((): StoredSession => ({ status: 'unconfirmed' }))
        .then((stored) => {
          checking = false
          if (cancelled) return
          if (stored.status === 'signedIn') setSession({ status: 'signedIn' })
          else if (stored.status === 'signedOut') {
            cancelled = true
            setSession({ status: 'clearingBooks', keepPodcasts: true })
          }
        })
    }
    const stop = device.watchConnectivity(check)
    document.addEventListener('visibilitychange', check)
    return () => {
      cancelled = true
      stop()
      document.removeEventListener('visibilitychange', check)
    }
  }, [session.status, auth, device])

  // The page's loading screen stays up until it is known which screen to open on.
  // A layout effect, so the loading screen starts to go in the same step that
  // draws the screen under it, not some time after.
  const loading = session.status === 'loading' || (session.status === 'clearingBooks' && !session.keepPodcasts)
  useLayoutEffect(() => {
    if (!loading) dismissSplash()
  }, [loading])

  if (loading) return null

  if (session.status === 'clearFailed') {
    return (
      <main className="sign-in">
        <p role="alert">Couldn’t clear book access. Try again before signing in.</p>
        <button type="button" onClick={() => setSession({ status: 'clearingBooks' })}>Retry</button>
      </main>
    )
  }

  if (session.status === 'signedOut') {
    return <SignInScreen signIn={auth.signIn} onSignedIn={() => setSession({ status: 'signedIn' })} />
  }

  return (
    <SignedInApp
      books={session.status === 'expired' || session.status === 'clearingBooks' ? undefined : books}
      data={data}
      player={player}
      device={device}
      downloads={services.downloads}
      sessionExpired={session.status === 'expired'}
      onSignIn={() => setSession({ status: 'signedOut' })}
      theme={theme}
      onChooseTheme={chooseTheme}
      onSignOut={async () => {
        let signedOut = true
        try {
          signedOut = (await auth.signOut()).ok
        } finally {
          // Signing out removes access from this device: what it keeps of the
          // library goes too, with changes not yet synced. Downloads stay, as
          // native code keeps them, and so does the theme, which is the
          // device's own.
          if (signedOut) {
            player.forgetAll()
            forgetLibrary(device.storage, (key) => key === THEME_KEY)
            setSession({ status: 'signedOut' })
          }
        }
        return signedOut
      }}
    />
  )
}
