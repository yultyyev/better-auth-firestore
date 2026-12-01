# Duplicate creates hang under `preferRest`

With `db.settings({ preferRest: true })`, Firestore answers a `create()` over an existing document with HTTP 409. google-gax maps every 409 to gRPC `ABORTED` (10), not `ALREADY_EXISTS` (6). The SDK retries commits that fail with `ABORTED`, so the duplicate is resent until the retry budget runs out. On the emulator (2026-12-01) the duplicate was resent about 48 times over 6 minutes and still hadn't failed when the check was stopped at 400 s.

Every flow that relies on a duplicate create failing waits that long under REST: `reserveVerificationValue`, the database rate limiter's first-request race, and the 1.7.28+ OTP race that `asUniqueViolation` fixes over gRPC. `asUniqueViolation` only maps code 6, and code 10 alone can't be treated as a duplicate because it also means transaction contention. A fix needs a create path that doesn't go through the retried commit, or that tells a 409 for an existing document apart from contention.
