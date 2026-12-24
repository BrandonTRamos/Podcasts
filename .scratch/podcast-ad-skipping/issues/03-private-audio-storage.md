# 03: Private audio storage

**What to build:** Publish an unedited test recording and its skip manifest together so that an authorized Listener can retrieve precisely the bytes analyzed. Use a test identity until the pilot gate is connected.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Keep S3 Standard objects private and immutable per Listener and recording. Apply 30-day expiration and least-privilege access. Leave production access disabled by default.
- [ ] Store status and a versioned manifest in DynamoDB. Require matching recording ID, digest, measured duration and valid ordered, non-overlapping source intervals before publishing ready. Accept an empty list.
- [ ] Authorize against verified ownership, deny other accounts, and issue short-lived range-capable URLs renewable only for the same object. Never use a URL as recording identity or expose feed credentials.
- [ ] Automate publish-to-read tests with disposable storage, including partial writes, wrong digests, cross-account requests, expired grants and a missing or expired object. No partial result is playable.
