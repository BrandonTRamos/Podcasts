# 03: Private audio storage

**What to build:** Publish an unedited test recording and its skip manifest together so that an authorized Listener can retrieve precisely the bytes analyzed. Use a test identity until the pilot gate is connected.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] Keep S3 Standard objects private and immutable per Listener and recording. Apply 30-day expiration and least-privilege access. Leave production access disabled by default.
- [x] Store status and a versioned manifest in DynamoDB. Require matching recording ID, digest, measured duration and valid ordered, non-overlapping source intervals before publishing ready. Accept an empty list.
- [x] Authorize against verified ownership, deny other accounts, and issue short-lived range-capable URLs renewable only for the same object. Never use a URL as recording identity or expose feed credentials.
- [x] Automate publish-to-read tests with disposable storage, including partial writes, wrong digests, cross-account requests, expired grants and a missing or expired object. No partial result is playable.

## Comments

- The storage stack is opt-in. No production resources, roles or routes were connected. The service denies access without an eligibility callback. Ticket 01 owns the gate, and tickets 05 and 06 connect publication and playback.
- The worker supplies a measured duration in seconds, a recording ID and a lowercase SHA-256 digest of the original file. Manifest version 1 uses source seconds. Grants last at most five minutes and renew against the recording ID, digest and S3 object version. Expiry is in Unix seconds.
- Run `npm test -- amplify/preparedAudio` for isolation, expiry, publication and CDK policy checks. Run `uv run amplify/preparedAudio/test/local.py` from the repo root for disposable S3 and DynamoDB tests with synthetic WAV audio. The expiry test advances a fake clock. The local AWS emulator verifies byte delivery and ranges with SDK-signed URLs.
