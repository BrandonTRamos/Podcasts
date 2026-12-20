import { Amplify } from 'aws-amplify'

/** `amplify_outputs.json`, as far as this needs to know it. */
export interface Outputs {
  auth: { identity_pool_id?: string; [key: string]: unknown }
  [key: string]: unknown
}

/**
 * Configures Amplify with everything but the identity pool. Nothing here uses
 * its AWS credentials, as the data API takes the user pool's tokens. But given
 * one, Amplify gets credentials before every request, and fails the request if
 * it can't. After each page load, every request made before the first answer
 * asks for the identity's ID as well. AWS allows 25 of those calls a second,
 * and a launch makes over 100 requests. On the owner's iPhone, refused calls
 * made pulling to refresh fail (`docs/iphone/latest-and-refresh.md`).
 */
export function configureAmplify(outputs: Outputs) {
  const auth = { ...outputs.auth }
  delete auth.identity_pool_id
  Amplify.configure({ ...outputs, auth })
}
