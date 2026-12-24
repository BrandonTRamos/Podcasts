# 01: Account eligibility and settings

**What to build:** Give the pilot Listener control over automatic skipping while every other Listener keeps the existing TinCan experience.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Default the server gate to off. Match only the configured owner against the authenticated Cognito subject. Expose the same eligibility decision to future worker and delivery operations.
- [ ] Show only the eligible Listener a persistent automatic skipping preference, initially on. Keep the preference separate from the server gate and from permission to analyze private or paid feeds.
- [ ] On loss of eligibility hide the controls after refresh. Clear account-specific state on sign-out or account change and ignore stale responses. Do not alter downloads, queues or Listening state.
- [ ] Automate two-account tests including the same subscription, a forged identity, an unavailable gate, a delayed response after account switching, and disabling the pilot without a new build.
