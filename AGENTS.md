# AI Assistant Guidelines

This document provides additional context for AI assistants working on this project. **Please read [README.md](./README.md) first** for project overview and features.

## Quick Reference

- **Package name:** `better-auth-firestore`
- **Main Documentation:** See [README.md](./README.md)
- **Contributing Guidelines:** See [CONTRIBUTING.md](./CONTRIBUTING.md)
- **Adapter Guide:** See [Better Auth Adapter Guide](https://www.better-auth.com/docs/guides/create-a-db-adapter)

## Current Project State

All phases are complete. The adapter is production-ready and actively maintained.

**Phase 1: Core Adapter** ✅ Complete  
**Phase 2: Collection naming strategies** ✅ Complete  
**Phase 3: Composite index tooling** ✅ Complete (`generateIndexSetupUrl`)  
**Phase 4: Emulator support** ✅ Complete  
**Phase 5: Tests (Vitest + Firestore Emulator)** ✅ Complete  
**Phase 6: CI/CD and Example Project** ✅ Complete  
**Phase 7: Migration from scoped package** ✅ Complete  

## Project Structure

```
src/
  firebase-adapter.ts    # Core Firestore adapter implementation
  firestore.ts           # initFirestore helper and Firestore utilities
  setup.ts               # generateIndexSetupUrl helper
  types.ts               # TypeScript types for adapter options
  index.ts               # Public exports
tests/
  *.test.ts              # Vitest integration tests (run against Firestore Emulator)
examples/
  nextjs/                # Next.js App Router example
  cloud-functions/       # Express in a Firebase Cloud Function behind Hosting (`__session` cookie)
scripts/                 # Build/release scripts
```

## Key Exports

```ts
import {
  firestoreAdapter,         // Main adapter factory
  initFirestore,            // Helper to initialize Firebase Admin + Firestore
  generateIndexSetupUrl,    // Generate Firebase Console URL for index creation
  backfillAccountIssuers,   // One-off data migration for Better Auth 1.7 (account.issuer)
} from "better-auth-firestore";
```

## Adapter Options

```ts
firestoreAdapter({
  firestore?: Firestore;          // Firebase Admin Firestore instance (default: getFirestore())
  namingStrategy?: "default" | "snake_case";  // Collection naming convention
  collections?: {
    users?: string;
    sessions?: string;
    accounts?: string;
    verificationTokens?: string;
  };
  debugLogs?: boolean | DBAdapterDebugLogOption;
  migrationChecks?: boolean;      // default true: warn once at startup if account docs lack `issuer` (Better Auth 1.7)
});
```

## CLI

`npx better-auth-firestore backfill-account-issuers [--apply]` (`src/cli.ts`, `bin/better-auth-firestore.js`) is the one-command form of the Better Auth 1.7 account-issuer migration: dry run by default, `--apply` to write, `--collection` / `--naming-strategy` / `--issuer provider=url` / `--service-account` / `--json`; exit 1 on collisions or unresolved documents, 2 on usage errors. Credentials resolve like `initFirestore()` (service account file, `FIREBASE_*` env trio, ADC, emulator). It is the answer to "existing users can't sign in after upgrading to 1.7.0–1.7.2" — the startup check logs the exact command.

## Firestore Index (Optional)

No composite index is required. Every method, plain and transactional, reads through `readMatches` in `src/firebase-adapter.ts`: per OR group, Firestore gets only the equality filters (or, when there are none, the range filters on a single field) — exactly what its automatic single-field indexes serve — and every other condition is checked in memory. A string of 1,500 UTF-8 bytes or more never reaches Firestore as the value of an `eq`, a range or a `starts_with`, or as an element of an `in` list (`fitsQuery`; 1,498 for `starts_with`, whose upper bound, the prefix's successor, can add 1; an array compared with `eq` is sent as it is): Firestore indexes only a value's first 1,500 bytes, the emulator rejects such a query value (`value for … is too large to be used in a query`), and production may answer one inconsistently. When no shorter equality narrows the group, such an equality or `starts_with` sends a range on the value's longest prefix that fits (`prefixRange`: `>=` the prefix, `<` its successor); an `in` that would be the group's Firestore filter reads its short values together and its long values by the prefix they share (`splitLongIn`); a long range bound reads `>=` the prefix (lower) or `<` its successor (upper); the whole value is always compared in memory, strings in Firestore's UTF-8 order (`compareRelational`). An `in` list is split into queries of at most 30 values, fewer next to three or more equalities, because Firestore counts every condition once per value toward its limit of 100 filters (`inChunkSize`). `tests/long-query-values.test.ts` pins it, with a twin value that shares the first 1,600 bytes. `findMany` with both a filter and a `sortBy` sorts in memory. So the verification-token lookup (`identifier ==` ordered by `createdAt desc`), the 1.7.22 consume cleanup (`identifier ==`, `id !=`, `createdAt <=`), session lists (`userId ==`, `expiresAt >`) and the rate limiter's `incrementOne` guards all work without a composite index; `tests/null-and-id-conditions.test.ts` records the filters each one sends. An unfiltered `findMany` sorted by a field some documents lack (admin `listUsers` sorted by `image`) also sorts in memory, because Firestore's `orderBy` returns only documents that have the field: `serverSortField` checks with two `count()` aggregations, and a descending sort on `id` always runs in memory. The in-memory sort follows Firestore's order (missing or null first ascending, strings by code point, ties by document id); `tests/unfiltered-sort.test.ts` and `tests/string-order.test.ts` pin it. A `starts_with` that Firestore evaluates is the same `prefixRange`, so it finds continuations above U+F8FF (emoji, fullwidth letters) too.

Older versions required composite indexes — on the verification collection (`identifier` ASC, `createdAt` DESC, `__name__` DESC; < v1.1) and on `rateLimit` (< v1.3). If a user reports `9 FAILED_PRECONDITION: The query requires an index` (often surfaced by Better Auth as `Failed to parse state`), the fix is to upgrade — not to create the index.

## Better Auth 1.7 Compatibility

- 1.7 made `incrementOne` and `consumeOne` **required** on custom adapters and removed the `transaction(findMany + updateMany)` fallback. Both are implemented natively in `src/firebase-adapter.ts` — on the plain adapter *and* on the transaction adapter (`runWithTransaction` hands whatever our `transaction()` passes to its callback to plugins as the current adapter). Adding them is additive: 1.6 prefers a native implementation when present, so one codebase supports 1.6 and 1.7. CI runs the suite against both.
- 1.7.0–1.7.2 identify accounts by `(issuer, accountId)`; `account.issuer` is required there. 1.7.3 went back to `(providerId, accountId)`, so it needs no backfill; the startup check and the issuer tests read `getAuthTables({}).account.fields.issuer` rather than the version, so they switch off on their own. Firestore has no `auth migrate`, so `backfillAccountIssuers` (`src/backfill-account-issuers.ts`, exposed as the CLI above) stamps existing documents. Rules mirror `@better-auth/core`: `credential` → `local:credential` (with `accountId = userId`), `siwe` → `local:siwe`, `google`/`apple`/`facebook`/`line` → the fixed real issuer their provider factory declares, and every provider that declares none → `local:oauth:<encodeURIComponent(providerId)>`. Providers whose real issuer depends on configuration or on the token (`cognito`, `paybin`, `microsoft`, and the fixed-id generic-OAuth helpers `okta`, `auth0`, `keycloak`, `microsoft-entra-id`) are **left unresolved** rather than guessed — supply them via `issuers` / `resolveIssuer` / `--issuer`. Do not "simplify" this back to a blanket `local:oauth:<providerId>`: that was the v1.3.0 bug, and it silently locked out every Google user until sign-in failed in production. Documents that v1.3.0 already mis-stamped are detected and repaired (`legacyIssuersRepaired`) even without `overwrite`, since 1.7 itself never writes that pairing. `warnIfAccountsLackIssuer` in `src/firebase-adapter.ts` runs once per process when the adapter is bound to a `betterAuth()` instance whose schema has `issuer` (two `count()` aggregations; `orderBy(issuer)` excludes documents missing the field) and warns with the exact command.
- `create` is an INSERT, never an upsert: both the plain and the transaction adapter write new documents with `create()` (a create staged over a delete of the same ref in one transaction is the one `set()`), so a second create with the same id fails the way it does in SQL and MongoDB. better-auth's first-writer-wins reservations (`reserveVerificationValue` — SAML assertion and DPoP proof replay protection, the SIWE email claim, the 1.7 unverified-account cleanup lock) depend on that failure. The failure must also read as a unique violation: 1.7.28+ stores OTP verification rows under an id derived from the identifier, and when concurrent sends race on it, `createOrFindVerification` returns the stored row only if `isUniqueViolation` (`@better-auth/core/db/internal`) accepts the error. That check knows SQL, MongoDB and Prisma codes, or a "duplicate key" message on an error with no `code`, and it returns the verdict of any `cause`. So `asUniqueViolation` replaces Firestore's gRPC `6 ALREADY_EXISTS`, from the plain `create()` and from the transaction commit where staged creates fail, with a plain `Error` whose message starts `Duplicate key:`, with no `code` and no `cause`. Firestore has no unique constraints; the one better-auth relies on, `rateLimit.key`, is restored by keying that model's documents by a SHA-256 of the key (`uniqueKeyDocId`), so a burst of concurrent first requests cannot create one row — and one budget — per request. `tests/create-uniqueness.test.ts` pins all of it. A create refuses an id that fails `isDocumentId` (`newDocumentRef`) with `is not a valid Firestore document id`; `tests/invalid-document-ids.test.ts` pins that and the lookups.
- Where clauses mean the same thing in every method (`readMatches` → `planGroup` per OR group → `matchesCondition` for the in-memory part), inside and outside transactions. The clause list is flat, as in Better Auth's own adapters: every AND clause must match and, if any clause has `connector: "OR"`, at least one of those must match too, whatever their order. `splitOrGroups` turns that into one group per OR clause, each with all the AND clauses, and groups that plan the same read share it (`isSameRead`); `tests/mixed-and-or-where.test.ts` pins it. Two Firestore facts drive the design:
  - Document IDs are metadata, not fields: `where("id", …)` matches nothing. A row's `id` is always its document's: an `id` in the body, which only an import or a hand-written document has, is ignored (`dbDataToAppData`). An `id` `eq`/`in` reads those documents by ref, after dropping ids that break Firestore's id rules (`isDocumentId`: a `/`, `.` or `..`, `__` + at least one character + `__` other than an imported Datastore numeric id `__id<int64>__`, a lone surrogate, more than 1,500 bytes), because `collection.doc()` given one throws or names a different document; such an id matches nothing. Imported Datastore documents with undocumented `__esc…__` / `__bytes…__` ids are the one casualty: they can't be found by id ([issue #124](https://github.com/yultyyev/better-auth-firestore/issues/124)). Every other `id` condition (`ne`, `not_in`, ranges) is compared with the document id in memory. better-auth pairs `id` with other clauses (`consumeOne` on a device code, `findTeamById` with `organizationId`, `findMany` with `id in […]` plus a range), and 1.7.22's `consumeVerificationValue` deletes `[identifier ==, id != latest.id, createdAt <= latest.createdAt]` inside its transaction.
  - The adapter never writes `undefined`, so an optional field nobody set is *missing*, and Firestore's `== null` only matches a stored null. Null therefore follows SQL and is evaluated in memory: `eq null` (IS NULL) matches a missing or null field, `ne null` (IS NOT NULL) only a value, and every other comparison with a missing or null field is false. 1.7.22 depends on it: oauth-provider's `findConsent` (`referenceId == null`), refresh-token rotation (`incrementOne` guarded by `revoked == null`), device-code approval (`userId == null`), `invalidateRefreshFamily` (`refreshId != null`).

  `tests/where-id-clauses.test.ts`, `tests/null-and-id-conditions.test.ts` and `tests/where-stored-values.test.ts` pin this.
- `SecondaryStorage.getAndDelete` / `increment` are required in 1.7; the test helper `tests/helpers/firestore-secondary-storage.ts` implements both (and encodes keys — better-auth keys contain `/`, which Firestore reads as a path separator).
- The transaction adapter is factory-wrapped, like the official MongoDB adapter: `transaction()` builds a per-transaction `CustomAdapter` (`createTransactionAdapter`) and passes it through `createAdapterFactory({ ...config, transaction: false })(options)` before handing it to the callback, so it receives the same mapped `modelName`/`fieldName`s, cleaned `where` clauses and transformed data (generated ids, `createdAt`/`updatedAt`, `emailVerified` defaults) as the plain adapter. better-auth calls the current adapter with schema model keys and raw data, so an unwrapped adapter silently targets the wrong collection as soon as a `modelName` is customized — `tests/transaction-model-name.test.ts` pins this. A custom `modelName` names the Firestore collection directly and takes precedence over the `collections` option, inside and outside transactions.

Helper (optional, for advanced/direct-query setups only): `generateIndexSetupUrl(projectId, databaseId?, collectionName?)` and `getIndexConfig(collectionName?)`. Both default `collectionName` to `verificationTokens` (use `verification_tokens` for snake_case).

## Important Constraints

- **Edge Runtime not supported** — Firebase Admin SDK requires Node.js. If a route sets `export const runtime = 'edge'`, the Admin SDK will not load. Standard Vercel deployments (Node.js serverless runtime) work fine.
- **FIREBASE_PRIVATE_KEY newlines** — Environment variables often store the key with literal `\n` strings. Users must call `.replace(/\\n/g, "\n")`.
- **Emulator support** — Set `FIRESTORE_EMULATOR_HOST=localhost:8080`; the Admin SDK automatically routes requests there. No credentials needed. The emulator does **not** enforce composite indexes, so index requirements only surface against real Firestore.
- **`undefined` inside json values** — The Admin SDK rejects `undefined` anywhere in a document (`Cannot use "undefined" as a Firestore value`) unless the app set `ignoreUndefinedProperties`. A top-level `undefined` means "not set" and is skipped (`buildFirestoreWriteData`). Inside plain objects and arrays, `storableValue` (via `normalizeWriteData`, so every create, update and `incrementOne` `set`, plain and in transactions) stores what `JSON.stringify` keeps, which is what Better Auth itself stores for an adapter without JSON support: `undefined` properties dropped, `undefined` array elements as null. Dates, Timestamps and other non-plain values are kept; an own `__proto__` key is dropped (the SDK never stores one); a value past 20 levels (the SDK's `MAX_DEPTH`), a cycle, or a non-map object (the SDK's own `isPlainObject` test) is left as it is for the SDK to reject, so none of them can overflow the stack first; a write whose values would copy more than 1,048,576 array elements and map entries (each takes at least a byte of a 1 MiB document) is refused (`can't fit in a Firestore document`, `spend`) before they are copied, so a sparse array's holes or a shared subtree's copies can't fill the heap. A value is copied only when something in it changes (a value with nothing to drop keeps its identity, so a transaction still finds a staged row by the array it wrote); one referenced again in the same write reuses its copy (`CopyBudget.copied`) and pays its cost again, so a shared map isn't rescanned per reference. `tests/nested-undefined.test.ts` pins it.
- **Rate limiter contention** — `rateLimit.storage: "database"` keeps one document per key and runs `incrementOne` on it in a transaction per request; Firestore serializes transactions on one document. Measured from a laptop against production (`nam5`, Standard edition, pessimistic): one key handled about 3–4 requests a second, and in bursts of 50, 100 and 200 the requests still waiting after about 13 s failed with `10 ABORTED: Aborted due to cross-transaction contention` (the emulator: `Transaction lock timeout` after about 20 s). It fails closed: the stored count equals the requests that succeeded. No adapter change lifts it: reading the hashed document by ref instead of a query helped at 50 but not at 100, more `maxAttempts` only lengthens the wait, and returning null on `ABORTED` would break `incrementOne`'s compare-and-swap callers (refresh-token rotation guarded by `revoked == null`). The README's troubleshooting entry recommends `ipAddressHeaders` and `secondaryStorage` or memory for bursty keys.

## Sister Package

`better-auth-firebase-auth` ([GitHub](https://github.com/yultyyev/better-auth-firebase-auth)) is the companion Firebase Authentication plugin. It handles Phone OTP, Google Sign-In, and Email/Password via Firebase. The two packages are designed to be used together:

- `better-auth-firestore` — database storage layer
- `better-auth-firebase-auth` — authentication/identity layer

## Code Style

- BiomeJS for formatting (tab indentation)
- TypeScript strict mode
- No classes — follow Better Auth's functional plugin conventions
- Keep functions small and focused

## Build Commands

```bash
pnpm install       # Install dependencies
pnpm build         # Build the project (outputs to dist/)
pnpm typecheck     # Typecheck src + tests without emitting
pnpm test          # Run tests (requires FIRESTORE_EMULATOR_HOST)
pnpm verify:pack   # Pack the tarball and import/type-check it from a scratch consumer (after pnpm build)
pnpm test:example <name>  # Run examples/<name> on the packed build against the emulator (after pnpm build; needs Docker)
pnpm lint          # Check for linting issues
pnpm lint:fix      # Fix auto-fixable linting issues
```

The build emits ESM only; `main` and both `exports["."]` conditions (`import`, `require`) point at `./dist/index.js`, and `require()` works through Node's `require(esm)` (>= 22.12). Never point `main` or `require` at a `.cjs` file — the build does not produce one, and that exact mistake shipped in every release up to 1.2.9. `pnpm verify:pack` is what catches it.

## Test Setup

Tests use Vitest and run against the Firestore Emulator:

```bash
docker run -d --rm -p 8080:8080 google/cloud-sdk:emulators \
  gcloud beta emulators firestore start --host-port=0.0.0.0:8080

FIRESTORE_EMULATOR_HOST=localhost:8080 pnpm vitest run
```

CI runs four things on every PR: the lint/build/test job as a matrix against the lockfile's Better Auth (1.7), the newest 1.7 release on npm, and the latest 1.6, each ending with `pnpm verify:pack`; a `types` job that typechecks and builds under TypeScript 5, 6 and 7; and an `example` job per folder under `examples/` (below). Keep all of them green — the adapter promises to work with every combination. The matrix step pins each line's newest release as an exact devDependency (`npm view`, then `npm pkg set` and `pnpm install`), because `pnpm add -D better-auth@1.7` keeps the locked 1.7.x and the existing caret, and `pnpm verify:pack` installs whatever that spec resolves to; on 1.7 it also pins the matching `@better-auth/test-utils`. Dependabot (`.github/dependabot.yml`) opens a weekly PR that bumps `better-auth` and `@better-auth/*` together, apart from the other dev dependencies; `examples/nextjs` (its own lockfile) and GitHub Actions get their own weekly updates.

`tests/conformance.test.ts` runs Better Auth's own adapter conformance suite (`@better-auth/test-utils/adapter`) in a separate emulator project. Keep `@better-auth/test-utils` on the same version as the `better-auth` devDependency; the file skips itself on the 1.6 job. Only `findMany - should select fields` is disabled, because `findMany` ignores `select`.

`pnpm test:example <name>` (`scripts/test-example.sh`, assertions in `scripts/test-example.mjs`) is the integration test for each example app. It packs this repo's build and installs it into a temp copy of `examples/<name>`, failing unless that copy resolved the packed version, not the npm release. It then starts a Firestore emulator container (unless `FIRESTORE_EMULATOR_HOST` is set), runs `pnpm build` and `pnpm start`, and checks over HTTP that:

- sign-up sets a session cookie;
- `get-session` returns the user;
- the user, session and account documents exist;
- `/protected` loads when signed in and redirects when signed out;
- sign-out deletes the session;
- email/password sign-in starts a new one;
- for an example with Better Auth's bearer plugin (it answers sign-in with `set-auth-token`), a frontend on `BETTER_AUTH_TRUSTED_ORIGINS` passes the CORS preflight, signs in, can read `set-auth-token`, and that token alone authenticates `get-session`. Without the header the step logs a skip.

An example folder must build with `pnpm build`, serve with `pnpm start` on `$PORT`, mount Better Auth at `/api/auth`, guard `/protected` with the session, and read `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET` and the `FIREBASE_*` trio. The `list-examples` job finds every folder under `examples/`, so a new example only needs to meet that contract.

An example with a `firebase.json` (`examples/cloud-functions`) is a Firebase project instead: `pnpm start` is `firebase emulators:start`, and the runner rewrites the copy's `firebase.json` so Hosting listens on `$PORT`, the other emulators sit on the ports after it, the UI is off and the Firestore emulator is dropped (the function gets the runner's through `FIRESTORE_EMULATOR_HOST`, which the Functions emulator passes on from its own environment). It writes `.firebaserc` and the secret to `.secret.local`. Firebase Hosting forwards only the `__session` cookie to a function, but its emulator forwards every cookie, so the assertions send back only `__session` (`EXAMPLE_SESSION_COOKIE`).

## Commit Messages

Follow Conventional Commits:

- `feat(adapter): description` — New features
- `fix(adapter): description` — Bug fixes
- `docs: description` — Documentation changes
- `chore: description` — Build/tooling changes
- `test: description` — Test changes

### What publishes a release

Nothing publishes on merge. A maintainer runs the Release workflow by hand
(`gh workflow run release.yml -R yultyyev/better-auth-firestore`), and
`semantic-release` then publishes from the commits on `main` since the last tag:
`feat` (minor), `fix` and `perf` (patch), `chore(security)` (patch), and a
`BREAKING CHANGE` footer on any type (major). Without that footer, `chore`,
`test`, `ci` and `docs` never publish, and never appear in the changelog. See
[.github/RELEASE.md](./.github/RELEASE.md).

Dependency bumps land as `chore(deps)` / `chore(deps-dev)` and are inert on
purpose: the package ships only `dist/` and `bin/` and declares every runtime
dependency as a peer, so a bump cannot change the published artifact. Merge
Dependabot PRs as-is.

Use `fix(deps):` or `chore(security):` when a change *should* reach consumers --
a `peerDependencies` range change, or a rebuild worth publishing. Those cut a
patch.

## References

- [Better Auth Documentation](https://www.better-auth.com/docs)
- [Better Auth Adapter Guide](https://www.better-auth.com/docs/guides/create-a-db-adapter)
- [Firebase Admin SDK Docs](https://firebase.google.com/docs/admin/setup)
- [Firestore Emulator](https://firebase.google.com/docs/emulator-suite/connect_firestore)
- [better-auth-firebase-auth](https://github.com/yultyyev/better-auth-firebase-auth)
