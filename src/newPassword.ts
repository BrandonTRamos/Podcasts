/** Preserve every character. Cognito enforces the pool's password policy. */
export function readNewPassword(fields: FormData) {
  const password = fields.get('newPassword')
  if (typeof password !== 'string' || !password) return { error: 'Enter a new password.' } as const
  if (password !== fields.get('confirmation')) return { error: 'The new passwords don’t match.' } as const
  return { password } as const
}
