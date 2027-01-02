import { useState, type FormEvent } from 'react'
import { NewPasswordFields } from './NewPasswordFields'
import { readNewPassword } from './newPassword'
import { SettingsIcon } from './Icons'
import { BackButton } from './ScreenHeader'
import { BookConnection } from './BookConnection'
import type { AdSkipping } from './useAdSkipping'
import type { Books } from './useBooks'
import { useSlidingPill } from './motion'
import type { AuthService, PlaybackLog } from './services'
import { type Theme, THEMES } from './theme'

const themeLabels: Record<Theme, string> = { system: 'System', light: 'Light', dark: 'Dark' }

/** The shortcut at the top right of each tab's screen. */
export function SettingsGear({
  returning = false,
  onOpen,
}: {
  returning?: boolean
  onOpen: () => void
}) {
  return (
    <div className="top-bars" data-returning={returning || undefined}>
      <button type="button" className="icon-button" aria-label="Settings" onClick={onOpen}>
        <SettingsIcon size={22} />
      </button>
    </div>
  )
}

export interface AccountSettings {
  username?: string
  adSkipping?: AdSkipping
  changePassword: AuthService['changePassword']
  onExpired(): void
}

/** How the app behaves on this device. Each setting is a section of its own. */
export function SettingsScreen({
  backLabel,
  onBack,
  shelf,
  theme,
  onChooseTheme,
  playbackLog,
  account,
  onSignOut,
}: {
  /** Where going back leads, as the back button shows it. */
  backLabel: string
  onBack: () => void
  shelf: Books
  theme: Theme
  onChooseTheme: (theme: Theme) => void
  playbackLog: PlaybackLog
  /** Absent while the session can't be used, as once it has expired. */
  account?: AccountSettings
  /** Whether it has been done. */
  onSignOut: () => Promise<boolean>
}) {
  const segmented = useSlidingPill<HTMLFieldSetElement>('label:has(:checked)', theme)
  return (
    <main className="settings">
      <BackButton label={backLabel} onBack={onBack} />
      <div className="tray">
        <h1>Settings</h1>
      </div>
      <section className="tray" aria-labelledby="settings-appearance">
        <h2 id="settings-appearance">Appearance</h2>
        <fieldset ref={segmented} className="segmented">
          <legend className="visually-hidden">Theme</legend>
          <span className="segmented-pill" aria-hidden="true" />
          {THEMES.map((each) => (
            <label key={each}>
              <input
                type="radio"
                name="theme"
                value={each}
                checked={each === theme}
                onChange={() => onChooseTheme(each)}
              />
              {themeLabels[each]}
            </label>
          ))}
        </fieldset>
        <p className="settings-hint">System follows this device’s light or dark appearance.</p>
      </section>
      {account?.adSkipping?.eligible && (
        <section className="tray" aria-labelledby="settings-podcasts">
          <h2 id="settings-podcasts">Podcasts</h2>
          <label className="settings-switch">
            Automatically skip ads
            <input
              type="checkbox"
              role="switch"
              className="switch"
              checked={account.adSkipping.enabled}
              onChange={(event) => account.adSkipping?.choose(event.target.checked)}
            />
          </label>
          <p className="settings-hint">
            When available, new streams and downloads use audio with detected ads removed. Existing downloads stay as they are.
            While online, choose Play Original in an episode’s menu to restart it from the publisher.
          </p>
        </section>
      )}
      <Account account={account} onSignOut={onSignOut} />
      <BookConnection shelf={shelf} />
      <CopyPlaybackLog log={playbackLog} />
    </main>
  )
}

/** Hands over the playback log: copied, or shown to be copied by hand where the browser won't copy. */
function CopyPlaybackLog({ log }: { log: PlaybackLog }) {
  const [outcome, setOutcome] = useState<{ copied: number } | { uncopied: string } | null>(null)

  async function copy() {
    const lines = log.lines()
    const text = lines.join('\n')
    try {
      await navigator.clipboard.writeText(text)
      setOutcome({ copied: lines.length })
    } catch {
      setOutcome({ uncopied: text })
    }
  }

  return (
    <section className="tray" aria-labelledby="settings-playback-log">
      <h2 id="settings-playback-log">Playback log</h2>
      <button type="button" className="outline" onClick={() => void copy()}>
        Copy playback log
      </button>
      <p className="settings-hint" role="status">
        {outcome && 'copied' in outcome
          ? `Copied ${outcome.copied} ${outcome.copied === 1 ? 'line' : 'lines'}.`
          : 'What playback did lately on this device, for working out why it went wrong. Copy it soon after it does.'}
      </p>
      {outcome && 'uncopied' in outcome && (
        <textarea className="playback-log" aria-label="Playback log" readOnly rows={8} value={outcome.uncopied} />
      )}
    </section>
  )
}

const passwordErrors = {
  unavailable: 'Connect to the internet and wait for TinCan to confirm your session, then try again.',
  incorrect: 'Check your current password and try again. If the connection dropped, the change may have worked. Try signing in with your new password next time or use password recovery.',
  rejected: 'Choose a different new password that meets the requirements.',
  invalid: 'Check both passwords and try again.',
  limited: 'Too many attempts. Wait a while before trying again.',
  uncertain: 'TinCan couldn’t confirm the change. Try signing in with your new password next time or use password recovery.',
}

/** The TinCan sign-in: its password, while the session can be used, and signing out, always. */
function Account({ account, onSignOut }: { account?: AccountSettings; onSignOut: () => Promise<boolean> }) {
  const [signOut, setSignOut] = useState<'idle' | 'ending' | 'failed'>('idle')

  async function handleSignOut() {
    setSignOut('ending')
    setSignOut((await onSignOut()) ? 'idle' : 'failed')
  }

  return (
    <section className="tray" aria-labelledby="settings-account">
      <h2 id="settings-account">TinCan account</h2>
      {account && <ChangePassword {...account} />}
      <button type="button" disabled={signOut === 'ending'} onClick={() => void handleSignOut()}>
        Sign out
      </button>
      {signOut === 'failed' && <p role="alert">Couldn’t sign out. Your sign-in may still be on this device. Try again.</p>}
    </section>
  )
}

function ChangePassword({ username, changePassword, onExpired }: AccountSettings) {
  const [state, setState] = useState<'closed' | 'editing' | 'saving' | 'changed'>('closed')
  const [error, setError] = useState<string>()
  const saving = state === 'saving'

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    const form = event.currentTarget
    const fields = new FormData(form)
    const next = readNewPassword(fields)
    if (next.error) return setError(next.error)
    setError(undefined)
    setState('saving')
    const result = await changePassword(String(fields.get('currentPassword')), next.password, () => form.isConnected)
    if (!form.isConnected) return
    if (result === 'expired') return onExpired()
    if (result === 'changed') setState('changed')
    else {
      setState('editing')
      setError(passwordErrors[result])
    }
  }

  return (
    <>
      {state === 'editing' || saving ? (
        <form onSubmit={submit}>
          {username && <input type="hidden" name="username" autoComplete="username" value={username} />}
          <label>
            Current password
            <input type="password" name="currentPassword" autoComplete="current-password" required disabled={saving} />
          </label>
          <NewPasswordFields disabled={saving} />
          {error && <p role="alert">{error}</p>}
          <button type="submit" className="primary" disabled={saving}>
            Save password
          </button>
          <button type="button" className="outline" disabled={saving} onClick={() => setState('closed')}>
            Cancel
          </button>
        </form>
      ) : (
        <button type="button" className="outline" onClick={() => { setError(undefined); setState('editing') }}>
          Change password
        </button>
      )}
      <p className="settings-hint" role="status">
        {saving && 'Changing password…'}
        {state === 'changed' && 'Password changed. Use your new password next time you sign in.'}
      </p>
    </>
  )
}
