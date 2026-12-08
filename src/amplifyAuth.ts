import { getCurrentUser, signIn, signOut } from 'aws-amplify/auth'
import type { AuthService, SignInResult, StoredSession } from './services'

/**
 * Amplify's own sign-in, to the user pool it was configured with. Apart from
 * the data API (`amplifyServices.ts`), so that the simulator's build can sign
 * in to the stand-in Cognito without it.
 */
export function amplifyAuth(): AuthService {
  return {
    async storedSession(): Promise<StoredSession> {
      try {
        const user = await getCurrentUser()
        return { status: 'signedIn', user: { email: user.signInDetails?.loginId ?? user.username } }
      } catch (error) {
        // No tokens stored, or Cognito refused to renew them for good (Amplify then clears them).
        const name = error instanceof Error ? error.name : ''
        if (name === 'UserUnAuthenticatedException' || SESSION_ENDED.some((ended) => name.startsWith(ended))) {
          return { status: 'signedOut' }
        }
        // The tokens have expired and renewing them failed for now, as it does with no network.
        return { status: 'unconfirmed' }
      }
    },

    async signIn(email, password): Promise<SignInResult> {
      try {
        const result = await signInClearingStaleSession(email, password)
        if (result.isSignedIn) return { ok: true, user: { email } }
        return {
          ok: false,
          message: `This account needs a step TinCan does not support (${result.nextStep.signInStep}). See the README.`,
        }
      } catch (error) {
        const name = error instanceof Error ? error.name : ''
        if (name === 'NotAuthorizedException' || name === 'UserNotFoundException') {
          return { ok: false, message: 'Incorrect email or password.' }
        }
        return { ok: false, message: 'Sign-in failed. Check your connection and try again.' }
      }
    },

    async signOut() {
      await signOut()
      return { ok: true }
    },
  }
}

/** Errors renewing a session that mean it is over: Amplify clears its tokens on these. */
const SESSION_ENDED = [
  'NotAuthorizedException',
  'TokenRevokedException',
  'UserNotFoundException',
  'PasswordResetRequiredException',
  'UserNotConfirmedException',
  'RefreshTokenReuseException',
]

/** Signs in; if leftover tokens make Cognito think a session exists, drops them and retries once. */
async function signInClearingStaleSession(email: string, password: string) {
  try {
    return await signIn({ username: email, password })
  } catch (error) {
    if (!(error instanceof Error && error.name === 'UserAlreadyAuthenticatedException')) throw error
    await signOut()
    return signIn({ username: email, password })
  }
}
