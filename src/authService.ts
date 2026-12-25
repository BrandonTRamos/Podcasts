export interface User {
  id: string
  email: string
}

export type SignedIn = { ok: true; user: User }
export type PasswordSetup = {
  ok: false
  step: 'newPassword'
  message: string
  /** Claim the still-open form just before committing the completed session. */
  confirm(password: string, claim: () => boolean): Promise<SignedIn | { ok: false; message: string; retry?: boolean }>
}
export type SignInResult = SignedIn | PasswordSetup | { ok: false; step?: 'resetPassword'; message: string }

/** `ok` is false if this device still has the session, and the listener is still signed in. */
export type SignOutResult = { ok: boolean }

/** The session stored on this device, as far as can be told. */
export type StoredSession =
  | { status: 'signedIn'; user: User }
  | { status: 'signedOut' }
  /**
   * A session is stored, but whether it still holds can't be told: it has
   * expired, and renewing it needs the network. The listener stays in.
   */
  | { status: 'unconfirmed' }

export type ChangePasswordResult =
  | 'changed'
  | 'incorrect'
  | 'expired'
  | 'rejected'
  | 'invalid'
  | 'limited'
  | 'unavailable'
  | 'uncertain'

export type ResetPasswordResult = 'reset' | 'incorrect' | 'expired' | 'rejected' | 'limited' | 'uncertain'

export interface AuthService {
  refreshPreparedAccess?(stillSignedIn: (subject: string) => boolean): Promise<boolean>
  /** Only the verified original account can read the completed migration receipt. */
  originalListener?(): Promise<string | undefined>
  /** The session stored on this device. Needs no network unless it has expired. */
  storedSession(): Promise<StoredSession>
  /** Check connectivity and that the form is still open before sending, including after token renewal. */
  changePassword(current: string, replacement: string, canSubmit: () => boolean): Promise<ChangePasswordResult>
  requestResetCode(email: string): Promise<'code' | 'reset' | 'limited' | 'unavailable'>
  confirmReset(email: string, code: string, newPassword: string): Promise<ResetPasswordResult>
  /** Challenge tokens stay private to this attempt until the session accepts them. */
  signIn(email: string, password: string, setupTokens?: Record<string, string>): Promise<SignInResult>
  /** Called on local removal, before waiting for network revocation. */
  signOut(removed?: () => void): Promise<SignOutResult>
}
