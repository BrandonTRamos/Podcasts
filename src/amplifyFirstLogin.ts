import { Amplify, createAmplifyContext } from 'aws-amplify'
import { createUserPoolsTokenProvider } from 'aws-amplify/adapter-core'
import { confirmSignIn, getCurrentUser, signIn, signOut } from 'aws-amplify/auth'
import type { PasswordSetup } from './services'

// Amplify shares a challenge across all contexts and can change it mid-call.
// Even a cancelled confirmation owns it until the SDK settles. Reject a new
// submission immediately so we never queue a password for later.
let busy = false
let revision = 0

export function beginSignIn() {
  if (busy) return
  busy = true
  return ++revision
}

export function newPasswordChallenge(email: string, tokens: Record<string, string>, attempt: number): PasswordSetup {
  const interrupted = { ok: false, message: 'Password setup interrupted. Sign in again. If you already submitted a new password, try it first.' } as const
  return {
    ok: false,
    step: 'newPassword',
    message: 'Choose your own TinCan password',
    async confirm(password) {
      if (busy || attempt !== revision) return interrupted
      busy = true
      try {
        const context = challengeContext(tokens)
        const completed = await confirmSignIn(context, { challengeResponse: password })
        revision++
        if (completed.isSignedIn) {
          const { userId } = await getCurrentUser(context)
          if (userId) return { ok: true, user: { id: userId, email } }
        }
        return { ok: false, message: 'TinCan can’t complete this sign-in. Contact your administrator.' }
      } catch (error) {
        const name = error instanceof Error ? error.name : ''
        if (['InvalidPasswordException', 'PasswordHistoryPolicyViolationException', 'InvalidParameterException'].includes(name)) {
          return { ok: false, retry: true, message: 'Choose a different password that meets the requirements.' }
        }
        // An unknown next step can replace Amplify's active challenge even
        // when the SDK then throws while interpreting it.
        revision++
        if (['NotAuthorizedException', 'SignInException'].includes(name)) return interrupted
        return { ok: false, message: 'Couldn’t confirm the change. Try to sign in with your new password, then your temporary password.' }
      } finally {
        finishSignInStep()
      }
    },
  }
}

// confirmSignIn writes tokens before resolving. Give each challenge a private
// in-memory store so even a late success cannot touch the current listener.
function challengeContext(tokens: Record<string, string>) {
  const config = Amplify.getConfig()
  if (!config.Auth) throw new Error('Auth unavailable')
  const tokenProvider = createUserPoolsTokenProvider(config.Auth, {
    async getItem(key) { return tokens[key] ?? null },
    async setItem(key, value) { tokens[key] = value },
    async removeItem(key) { delete tokens[key] },
    async clear() { for (const key of Object.keys(tokens)) delete tokens[key] },
  })
  return createAmplifyContext(config, { Auth: { tokenProvider } })
}

// Amplify keeps the active challenge in memory and mirrors it to sessionStorage.
// TinCan never resumes setup on a new page. Leave unrelated storage alone.
export function finishSignInStep() {
  busy = false
  try {
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith('CognitoSignInState.')) sessionStorage.removeItem(key)
    }
  } catch {
    // Storage can be blocked even when Amplify succeeds in memory.
    // Never lose the authenticated subject after tokens have been written.
  }
}

/** Signs in; if leftover tokens make Cognito think a session exists, drops them and retries once. */
export async function signInClearingStaleSession(email: string, password: string) {
  try {
    return await signIn({ username: email, password })
  } catch (error) {
    if (!(error instanceof Error && error.name === 'UserAlreadyAuthenticatedException')) throw error
    await signOut()
    return signIn({ username: email, password })
  }
}
