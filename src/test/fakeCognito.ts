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
  /** The subject with pending access. */
  temporary?: string
  extraStep: 'SOFTWARE_TOKEN_MFA' | 'MFA_SETUP' | undefined
  readonly mfaResponses: string[] = []
  temporaryExpired = false
  loseSetupResponse = false
  setupError?: string
  readonly setups: string[] = []
  /** Sign-ins are refused, as with a wrong password. */
  refuseSignIn = false
  resetRequired = false
  subject = 'example-user'
  /** The session is over: renewals are refused, as when it was signed in to too long ago. */
  sessionOver = false
  /** Nothing can be reached. */
  offline = false
  /** The refresh tokens sent to be ended, as signing out does. */
  readonly ended: string[] = []
  readonly tokenSeconds = 3600
  readonly changes: { PreviousPassword: string; ProposedPassword: string; AccessToken: string }[] = []
  changeError?: string
  changeMessage?: string
  loseChangeResponse = false
  dropNextReply?: 'ChangePassword' | 'ConfirmForgotPassword'
  readonly resetRequests: string[] = []
  requestError?: string
  resetError?: string
  loseResetResponse = false
  readonly resets: { Username: string; ConfirmationCode: string; Password: string }[] = []
  #signIns = 0
  #renewals = 0
  #held: Record<string, (() => void)[]> = {}

  constructor() {
    vi.stubGlobal('fetch', (_url: unknown, init?: RequestInit) => this.#answer(init))
  }

  /** Successful token renewals across launches. */
  get renewals() {
    return this.#renewals
  }

  /** From now on, this kind of call is answered only by the function returned. */
  hold(operation: 'AssociateSoftwareToken' | 'GetTokensFromRefreshToken' | 'RevokeToken' | 'ChangePassword' | 'RespondToAuthChallenge' | 'ForgotPassword' | 'ConfirmForgotPassword') {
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
    const request = JSON.parse(String(init!.body)) as Record<string, string> & { ChallengeResponses: Record<string, string> }
    if (operation === 'RevokeToken') this.ended.push(request.Token)
    if (operation === 'ChangePassword') {
      const { PreviousPassword, ProposedPassword, AccessToken } = request
      this.changes.push({ PreviousPassword, ProposedPassword, AccessToken })
    }
    if (operation === 'ForgotPassword') this.resetRequests.push(request.Username)
    if (operation === 'ConfirmForgotPassword') {
      const { Username, ConfirmationCode, Password } = request
      this.resets.push({ Username, ConfirmationCode, Password })
    }
    const subject = this.subject
    const extraStep = this.extraStep
    const held = this.#held[operation]
    if (held && request.ChallengeName !== 'PASSWORD_VERIFIER') await new Promise<void>((resolve) => held.push(resolve))

    if (operation === this.dropNextReply) {
      this.dropNextReply = undefined
      throw new TypeError('Failed to fetch')
    }
    switch (operation) {
      case 'AssociateSoftwareToken':
        return answer({ Session: 'fake-mfa-next', SecretCode: 'fake-mfa-secret' })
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
        if (this.temporaryExpired) return refusal('NotAuthorizedException', 'Temporary password has expired and must be reset by an administrator.')
        if (this.refuseSignIn) return refusal('NotAuthorizedException')
        if (this.resetRequired) return refusal('PasswordResetRequiredException')
        if (request.ChallengeName === 'NEW_PASSWORD_REQUIRED') {
          const { NEW_PASSWORD } = request.ChallengeResponses
          this.setups.push(NEW_PASSWORD)
          if (request.Session !== 'fake-setup-' + subject) return refusal('NotAuthorizedException')
          if (extraStep) return answer({
            ChallengeName: extraStep,
            ChallengeParameters: { MFAS_CAN_SETUP: '["SOFTWARE_TOKEN_MFA"]' },
            Session: 'fake-mfa',
          })
          if (this.loseSetupResponse) throw new TypeError('Failed to fetch')
          if (this.setupError) return refusal(this.setupError, NEW_PASSWORD)
          if (this.temporary === subject) this.temporary = undefined
        } else if (request.ChallengeName === 'MFA_SETUP' || request.ChallengeName === 'SOFTWARE_TOKEN_MFA') {
          this.mfaResponses.push(request.ChallengeResponses.EMAIL ?? request.ChallengeResponses.SOFTWARE_TOKEN_MFA_CODE)
          return refusal('NotAuthorizedException')
        } else if (this.temporary === subject) {
          return answer({
            ChallengeName: 'NEW_PASSWORD_REQUIRED',
            ChallengeParameters: { requiredAttributes: '[]', userAttributes: '{}' },
            Session: 'fake-setup-' + subject,
          })
        }
        this.#signIns += 1
        return answer({ AuthenticationResult: { ...this.#tokens(subject), RefreshToken: `fake-refresh-${this.#signIns}` } })
      case 'GetTokensFromRefreshToken':
        if (this.sessionOver) return refusal('NotAuthorizedException')
        this.#renewals += 1
        return answer({ AuthenticationResult: this.#tokens() })
      case 'ChangePassword':
        if (this.loseChangeResponse) throw new TypeError('Failed to fetch')
        if (this.changeError) return refusal(this.changeError, this.changeMessage ?? request.ProposedPassword)
        return answer({})
      case 'ForgotPassword':
        if (this.requestError) return refusal(this.requestError, 'Private delivery details')
        return answer({ CodeDeliveryDetails: { AttributeName: 'email', DeliveryMedium: 'EMAIL', Destination: 'o***@e***' } })
      case 'ConfirmForgotPassword':
        if (this.loseResetResponse) throw new TypeError('Failed to fetch')
        if (this.resetError) return refusal(this.resetError, request.Password + request.ConfirmationCode)
        return answer({})
      case 'RevokeToken':
        return answer({})
      default:
        throw new Error(`Nothing here answers ${operation}`)
    }
  }

  #tokens(subject = this.subject) {
    const now = Math.floor(Date.now() / 1000)
    const token = (use: string) => {
      const payload = {
        iss: `https://cognito-idp.us-east-1.amazonaws.com/${fakeOutputs.auth.user_pool_id}`,
        sub: subject,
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

const refusal = (type: string, message = type) => new Response(JSON.stringify({ __type: type, message }), { status: 400 })
