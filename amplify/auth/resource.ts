import { defineAuth } from '@aws-amplify/backend'

/**
 * Cognito accounts, signed in by email. Self-sign-up and guest access are
 * switched off in `backend.ts`; accounts are created by an admin.
 */
export const auth = defineAuth({
  loginWith: {
    email: true,
  },
})
