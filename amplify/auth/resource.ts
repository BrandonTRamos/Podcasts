import { defineAuth } from '@aws-amplify/backend'

/**
 * Each listener signs in by email. Self-sign-up and guest access are
 * switched off in `backend.ts`; an admin creates every account.
 */
export const auth = defineAuth({
  loginWith: {
    email: true,
  },
})
