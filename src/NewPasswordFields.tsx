export function NewPasswordFields({ disabled = false }: { disabled?: boolean }) {
  return (
    <>
      <p id="password-rules" className="settings-hint">
        Use at least 8 characters with uppercase and lowercase letters, a number and a symbol.
      </p>
      <label>
        New password
        <input
          type="password"
          name="newPassword"
          autoComplete="new-password"
          aria-describedby="password-rules"
          required
          disabled={disabled}
        />
      </label>
      <label>
        Confirm new password
        <input type="password" name="confirmation" autoComplete="new-password" required disabled={disabled} />
      </label>
    </>
  )
}
