import { vi } from 'vitest'

/** What Amplify is configured with. Nothing in it is real. */
export const fakeOutputs = {
  version: '1.4',
  auth: {
    aws_region: 'us-east-1',
    user_pool_id: 'us-east-1_example',
    user_pool_client_id: 'example-client',
  },
}

/** A username with dots, as Amplify puts it in the keys that it stores tokens by. */
const USERNAME = 'example.user.1'

/**
 * Stands in for Cognito at the network, for Amplify's own code to sign in to,
 * renew with and sign out of. It can't check a password, so it is told when to
 * refuse one. Each token says what it is, and can't be taken for a real one.
 */
export class FakeCognito {
  /** Sign-ins are refused, as with a wrong password. */
  refuseSignIn = false
  invitation: 'new' | 'expired' | undefined
  /** The session is over: renewals are refused, as when it was signed in to too long ago. */
  sessionOver = false
  /** Nothing can be reached. */
  offline = false
  /** The refresh tokens sent to be ended, as signing out does. */
  readonly ended: string[] = []
  /** How long the tokens given from now on last. A negative time makes ones that have already expired. */
  tokenSeconds = 3600
  #signIns = 0
  #renewals = 0
  #held: Record<string, (() => void)[]> = {}

  constructor() {
    vi.stubGlobal('fetch', (_url: unknown, init?: RequestInit) => this.#answer(init))
  }

  /** From now on, this kind of call is answered only by the function returned. */
  hold(operation: 'GetTokensFromRefreshToken' | 'RevokeToken'): { waiting: () => number; release: () => void } {
    const held: (() => void)[] = (this.#held[operation] = [])
    return {
      waiting: () => held.length,
      release: () => {
        delete this.#held[operation]
        held.forEach((answer) => answer())
      },
    }
  }

  async #answer(init?: RequestInit): Promise<Response> {
    const target = new Headers(init?.headers).get('x-amz-target') ?? ''
    const operation = target.split('.').at(-1)!
    if (this.offline || !operation) throw new TypeError('Failed to fetch')
    const request = JSON.parse(String(init!.body)) as Record<string, string>
    if (operation === 'RevokeToken') this.ended.push(request.Token)
    const held = this.#held[operation]
    if (held) await new Promise<void>((resolve) => held.push(resolve))

    switch (operation) {
      case 'InitiateAuth':
        return answer({
          ChallengeName: 'PASSWORD_VERIFIER',
          ChallengeParameters: {
            SRP_B: '2',
            SALT: '1',
            SECRET_BLOCK: btoa('fake secret block'),
            USER_ID_FOR_SRP: USERNAME,
            USERNAME,
          },
        })
      case 'RespondToAuthChallenge':
        if (this.refuseSignIn) return refusal('NotAuthorizedException')
        if (this.invitation && request.ChallengeName === 'PASSWORD_VERIFIER') {
          return answer({ ChallengeName: 'NEW_PASSWORD_REQUIRED', Session: 'one-invitation',
            ChallengeParameters: { USERNAME, requiredAttributes: '[]' } })
        }
        if (this.invitation) {
          if (this.invitation === 'expired' || request.Session !== 'one-invitation' || request.ChallengeName !== 'NEW_PASSWORD_REQUIRED') {
            return refusal('NotAuthorizedException')
          }
          const response = request.ChallengeResponses as unknown as Record<string, string>
          if (response.NEW_PASSWORD.length < 8) return refusal('InvalidPasswordException')
          this.invitation = undefined
        }
        this.#signIns += 1
        return answer({ AuthenticationResult: { ...this.#tokens(), RefreshToken: `fake-refresh-${this.#signIns}` } })
      case 'GetTokensFromRefreshToken':
        if (this.sessionOver) return refusal('NotAuthorizedException')
        this.#renewals += 1
        return answer({ AuthenticationResult: this.#tokens() })
      case 'RevokeToken':
        return answer({})
      default:
        throw new Error(`Nothing here answers ${operation}`)
    }
  }

  #tokens() {
    const now = Math.floor(Date.now() / 1000)
    const token = (use: string) => {
      const payload = {
        iss: `https://cognito-idp.us-east-1.amazonaws.com/${fakeOutputs.auth.user_pool_id}`,
        sub: 'example-user',
        username: USERNAME,
        'cognito:username': USERNAME,
        origin_jti: `fake-sign-in-${this.#signIns}`,
        use,
        renewal: this.#renewals,
        iat: now,
        exp: now + this.tokenSeconds,
      }
      return `fake-${use}.${btoa(JSON.stringify(payload))}.not-signed`
    }
    return { AccessToken: token('access'), IdToken: token('id'), ExpiresIn: this.tokenSeconds }
  }
}

const answer = (body: object) => new Response(JSON.stringify(body), { status: 200 })

const refusal = (type: string) => new Response(JSON.stringify({ __type: type, message: type }), { status: 400 })
