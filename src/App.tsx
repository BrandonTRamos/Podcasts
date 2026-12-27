import { useEffect, useLayoutEffect, useState } from 'react'
import { LocalDates, useLocalDates } from './localDates'
import { openLibrary } from './deviceAccount'
import type { Services, StoredSession } from './services'
import { SignedInApp } from './SignedInApp'
import { SignInScreen } from './SignInScreen'
import { dismissSplash } from './splash'
import { useAdSkipping } from './useAdSkipping'
import { useTheme } from './theme'

type Session =
  | { status: 'loading'; result?: StoredSession }
  | { status: 'ending' }
  | { status: 'clearingBooks' }
  | { status: 'clearFailed' }
  | StoredSession
  /** Found expired for good once back online. The app stays open, asking the listener to sign in again. */
  | { status: 'expired' }

export function App({ services }: { services: Services }) {
  const { auth, device, player, books } = services
  const dates = useLocalDates()
  const [session, setSession] = useState<Session>({ status: 'loading' })
  useEffect(() => {
    if (session.status !== 'loading') return
    let cancelled = false
    const storedSession = session.result ? Promise.resolve(session.result) : auth
      .storedSession()
      .catch((): StoredSession => ({ status: 'unconfirmed' }))
    void storedSession.then(async (stored) => {
      if (cancelled) return
      const { known } = await services.prepareAccount()
      if (cancelled) return
      if (stored.status === 'signedOut') {
        await books.disconnect()
        if (!cancelled) setSession({ status: known ? 'expired' : 'signedOut' })
      } else setSession(stored)
    }).catch(() => {
      if (!cancelled) setSession({ status: 'clearFailed' })
    })
    return () => { cancelled = true }
  }, [auth, books, services, session])

  // The native player and shelf can survive this page. A new sign-in must
  // wait for both to be cleared, even after a restart halfway through logout.
  useEffect(() => {
    if (session.status !== 'clearingBooks') return
    let cancelled = false
    if (player.getState().book) player.stop()
    void books.disconnect().then(
      () => { if (!cancelled) setSession({ status: 'expired' }) },
      () => { if (!cancelled) setSession({ status: 'clearFailed' }) },
    )
    return () => { cancelled = true }
  }, [books, player, session])

  // Once the network is back, renew the session, or find it can't be. Also
  // on returning to the foreground, as the browser can think it online when
  // nothing is reachable (a captive network), and so never say it came back.
  // Register before the library's connectivity listeners. They must wait for
  // the same listener's renewal before starting any queued writes.
  useLayoutEffect(() => {
    if (session.status !== 'unconfirmed' && session.status !== 'signedIn') return
    const owner = services.listenerId()
    let cancelled = false
    let checking = false
    const check = () => {
      if (cancelled || checking || !device.isOnline() || document.visibilityState === 'hidden') return
      checking = true
      auth
        .storedSession()
        .catch((): StoredSession => ({ status: 'unconfirmed' }))
        .then(async (stored) => {
          checking = false
          if (cancelled) return
          if (stored.status === 'signedOut' && !owner) {
            setSession({ status: 'loading', result: stored })
          } else if (stored.status === 'signedIn') {
            // A late keychain read can reveal a pending handover even when
            // this page initially had no listener to compare with.
            if (owner ? stored.user.id !== owner : !services.canSync()) {
              setSession({ status: 'loading', result: stored })
              return
            }
            const ready = await services.upgradeReady()
            if (cancelled || !services.canSync() || services.listenerId() !== stored.user.id) return
            if (ready) setSession({ status: 'loading', result: stored })
            else if (session.status === 'unconfirmed') {
              // A late keychain read may be the first chance to attach native
              // services. Preserve the screen already open in this case.
              if (!owner) await services.prepareAccount()
              if (!cancelled) setSession(stored)
            }
          } else if (stored.status === 'unconfirmed' && session.status === 'signedIn') {
            setSession({ status: 'unconfirmed' })
          } else if (stored.status === 'signedOut') {
            cancelled = true
            setSession({ status: 'clearingBooks' })
          }
        })
        .catch(() => { if (!cancelled) setSession({ status: 'clearFailed' }) })
    }
    const stop = device.watchConnectivity(check)
    document.addEventListener('visibilitychange', check)
    return () => {
      cancelled = true
      stop()
      document.removeEventListener('visibilitychange', check)
    }
  }, [session.status, auth, device, services])

  // The page's loading screen stays up until it is known which screen to open on.
  // A layout effect, so the loading screen starts to go in the same step that
  // draws the screen under it, not some time after.
  const loading = session.status === 'loading' || session.status === 'ending'
  useLayoutEffect(() => {
    if (!loading) dismissSplash()
  }, [loading])

  if (loading) return null

  if (session.status === 'clearFailed') {
    return (
      <main className="sign-in">
        <p role="alert">Couldn’t prepare this device. Try again before signing in.</p>
        <button type="button" onClick={() => setSession({ status: 'loading' })}>Retry</button>
      </main>
    )
  }

  if (session.status === 'signedOut') {
    return (
      <SignInScreen
        auth={auth}
        isOnline={device.isOnline}
        onSignedIn={(user) => setSession({ status: 'loading', result: { status: 'signedIn', user } })}
      />
    )
  }

  return (
    <LocalDates value={dates}>
      <Library services={services} session={session} setSession={setSession} />
    </LocalDates>
  )
}

function Library({ services, session, setSession }: {
  services: Services
  session: Session
  setSession(session: Session): void
}) {
  const { auth, books, player } = services
  const [{ device, data, connect, refreshPreparedAccess, setAutomaticAdSkipping }] = useState(() => openLibrary(services))
  useLayoutEffect(connect, [connect])
  const adSkipping = useAdSkipping(device, setAutomaticAdSkipping, refreshPreparedAccess)
  const [theme, chooseTheme] = useTheme(device.storage)

  return (
    <SignedInApp
      books={!services.listenerId() || session.status === 'expired' || session.status === 'clearingBooks' ? undefined : books}
      data={data}
      player={player}
      placeAudioOutput={services.placeAudioOutput}
      device={device}
      downloads={services.downloads}
      account={session.status === 'expired' || session.status === 'clearingBooks' ? undefined : {
        username: session.status === 'signedIn' ? session.user.email : undefined,
        adSkipping,
        changePassword: auth.changePassword,
        onExpired: () => setSession({ status: 'clearingBooks' }),
      }}
      sessionExpired={session.status === 'expired'}
      onSignIn={() => setSession({ status: 'signedOut' })}
      theme={theme}
      onChooseTheme={chooseTheme}
      onSignOut={async () => {
        if (!(await auth.signOut(() => setSession({ status: 'ending' }))).ok) return false
        setSession({ status: 'loading', result: { status: 'signedOut' } })
        return true
      }}
    />
  )
}
