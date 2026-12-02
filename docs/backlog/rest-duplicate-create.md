# Duplicate creates under `preferRest` don't fail promptly

With `db.settings({ preferRest: true })`, a `create()` over an existing document comes back as HTTP 409. google-gax maps HTTP 409 to gRPC `ABORTED` (10), not `ALREADY_EXISTS` (6), and the SDK retries commits that fail with `ABORTED`.

Observed on the emulator (2026-12-01): one duplicate `ref.create()` was resent about 48 times over 6 minutes, and it still hadn't failed when the check stopped at 400 s. Not checked: production Firestore, and a duplicate create inside a transaction.

Under REST, the 1.7.28+ OTP race that `asUniqueViolation` fixes over gRPC therefore still doesn't recover. `asUniqueViolation` maps only code 6, and code 10 alone also means contention. A fix needs a create path that either tells a 409 for an existing document apart from contention or isn't retried.
