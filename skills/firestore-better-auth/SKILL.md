---
name: firestore-better-auth
version: 1.1.0
description: >-
  Use Firestore as the database adapter for Better Auth (Firebase Admin SDK).
  Use when adding Better Auth to a Firebase or Google Cloud Firestore project
  without a SQL database (Postgres, MySQL), storing Better Auth users,
  sessions, accounts, and verification tokens in Firestore, using Better Auth
  together with Firebase Authentication (pair with better-auth-firebase-auth
  for phone OTP, Google, and email/password sign-in), looking for a Firebase
  adapter for Better Auth, choosing between Auth.js's @auth/firebase-adapter
  and Better Auth for a Firestore app, migrating from the
  Auth.js/NextAuth Firebase adapter to Better Auth, setting up Better Auth
  with a Firebase/Firestore backend in Next.js, NestJS, Node.js, or Firebase
  Cloud Functions (Express behind Firebase Hosting) or as the server for an
  Expo / React Native app, upgrading a
  Firestore-backed app to Better Auth 1.7 (account issuer backfill), or
  troubleshooting Firestore index errors, incrementOne errors, and
  FIREBASE_PRIVATE_KEY issues.
---

# Firestore Adapter for Better Auth

`better-auth-firestore` is the Firestore database adapter for [Better Auth](https://better-auth.com). It stores users, sessions, accounts, and verification tokens in Firestore using the Firebase Admin SDK.

**Package:** `better-auth-firestore` — [GitHub](https://github.com/yultyyev/better-auth-firestore) · [npm](https://www.npmjs.com/package/better-auth-firestore)

---

## Install

```bash
pnpm add better-auth-firestore firebase-admin better-auth
```

---

## Minimal setup

```ts
import { firestoreAdapter } from "better-auth-firestore";
import { betterAuth } from "better-auth";
import { getFirestore } from "firebase-admin/firestore";

export const auth = betterAuth({
  database: firestoreAdapter({ firestore: getFirestore() }),
});
```

---

## Full setup with credentials

```ts
import { betterAuth } from "better-auth";
import { firestoreAdapter, initFirestore } from "better-auth-firestore";
import { cert } from "firebase-admin/app";

const firestore = initFirestore({
  credential: cert({
    projectId: process.env.FIREBASE_PROJECT_ID!,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL!,
    privateKey: process.env.FIREBASE_PRIVATE_KEY!.replace(/\\n/g, "\n"),
  }),
  projectId: process.env.FIREBASE_PROJECT_ID!,
  name: "better-auth",
});

export const auth = betterAuth({
  database: firestoreAdapter({
    firestore,
    namingStrategy: "default", // or "snake_case"
    collections: {
      // users: "users",
      // sessions: "sessions",
      // accounts: "accounts",
      // verificationTokens: "verificationTokens",
    },
  }),
});
```

---

## Options

| Option | Type | Default | Description |
|---|---|---|---|
| `firestore` | `Firestore` | `getFirestore()` | Firebase Admin Firestore instance |
| `namingStrategy` | `"default" \| "snake_case"` | `"default"` | Collection naming convention |
| `collections` | `object` | see below | Override individual collection names |
| `debugLogs` | `boolean` | `false` | Enable verbose query logging |

**Default collection names:**
- `users` → `"users"`
- `sessions` → `"sessions"`
- `accounts` → `"accounts"`
- `verificationTokens` → `"verificationTokens"` (default) or `"verification_tokens"` (snake_case)

---

## Firestore composite index — not required (v1.1+)

No composite index is required. The adapter never combines a `where` filter with a Firestore `orderBy`: it applies the filter server-side and sorts the results in memory. Verification-token lookups (`identifier ==` ordered by `createdAt desc`) work with Firestore's automatic single-field indexes alone. As of v1.3 the same holds for `rateLimit.storage: "database"`: the native `incrementOne` sends only equality filters to Firestore and checks the limiter's range guards in memory inside a transaction.

An unfiltered `findMany` sorted by a field that some documents lack (for example the admin plugin's `listUsers` sorted by `image`) returns every document, missing values first when ascending: Firestore's `orderBy` would drop those documents, so the adapter checks with two `count()` aggregations and sorts such queries in memory.

Firestore indexes only the first 1,500 bytes of a string, and a query value of 1,500 bytes or more fails on the emulator. The adapter never sends one: a lookup by a longer value (a long email or token a client sent) reads the documents that share the start of the value (up to 1,498 bytes) and compares the whole value in memory.

**If sign-in fails with `9 FAILED_PRECONDITION: The query requires an index`** (Better Auth may surface this as `Failed to parse state`), you are on an older version. **Upgrade to v1.1 or later** — do not create the index. Any composite index created for a previous version can be removed afterward.

**Optional tooling** (only for advanced setups that query the verification collection directly, outside the adapter): `generateIndexSetupUrl(projectId, databaseId?, collectionName?)` and `getIndexConfig(collectionName?)`, plus the bundled `firestore.indexes.json`. These default to the `verificationTokens` collection (use `verification_tokens` for the snake_case strategy).

---

## Upgrading to Better Auth 1.7

Better Auth 1.7 needs adapter **v1.3+** (it made `incrementOne` a required adapter method; older adapters throw `Adapter "firestore" must implement incrementOne for atomic guarded counter updates` on rate limiting, organization invitations, device authorization, and two-factor). v1.3 also works with Better Auth 1.6, so upgrade the adapter first.

Better Auth 1.7.3+ identifies accounts by `(providerId, accountId)`, as 1.6 did, and needs no data migration, so upgrade straight to it. Only 1.7.0–1.7.2 identify accounts by `(issuer, accountId)` and store `issuer` on every account. Existing Firestore documents don't have it, and Firestore has no `npx auth migrate`, so **on those releases existing users cannot sign in until the field is backfilled**:

```bash
# Same credentials as the app (GOOGLE_APPLICATION_CREDENTIALS, FIREBASE_* vars, or --service-account key.json)
npx better-auth-firestore backfill-account-issuers            # dry run — review the report
npx better-auth-firestore backfill-account-issuers --apply    # write, with auth writes paused
# add --collection / --naming-strategy snake_case to match the adapter config.
# google/apple/facebook/line resolve to their real issuer automatically; pass
# --issuer <providerId>=<url> for providers whose issuer depends on config or
# the token — cognito, paybin, microsoft (Entra ID), okta, auth0, keycloak —
# e.g. --issuer okta=https://acme.okta.com. They are reported unresolved
# (exit 1) until you do, rather than stamped with a value that may be wrong.
```

> Ran the backfill on adapter **v1.3.0**? It stamped `local:oauth:google` (and the same for `apple`/`facebook`/`line`) instead of the real issuer, so those users still can't sign in. Upgrade and re-run the command — it detects and repairs those documents, reporting them as "wrong issuers left by the v1.3.0 backfill". The startup warning cannot catch this: the field is present, just wrong.

Programmatic equivalent: `backfillAccountIssuers({ firestore, dryRun, issuers, resolveIssuer })`. The adapter also warns once at startup (`[better-auth-firestore] … Run: npx better-auth-firestore backfill-account-issuers …`) when account documents lack `issuer`; `migrationChecks: false` disables the check.

Run the backfill before the first deploy on Better Auth 1.7.0–1.7.2 (the helper ships in v1.3 and is harmless on 1.6 and 1.7.3+). Full details: https://better-auth.com/docs/guides/1-7-upgrade-guide

---

## Environment variables

```bash
FIREBASE_PROJECT_ID=your-project-id
FIREBASE_CLIENT_EMAIL=firebase-adminsdk@your-project.iam.gserviceaccount.com
FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
```

**Important:** `FIREBASE_PRIVATE_KEY` often arrives with literal `\n` strings in env vars. Always replace them:

```ts
privateKey: process.env.FIREBASE_PRIVATE_KEY!.replace(/\\n/g, "\n")
```

---

## Migration from Auth.js / NextAuth Firebase adapter

The collection names match the Auth.js Firebase adapter's (`users`, `sessions`, `accounts`, `verificationTokens`), but some field names don't. Map them, or Better Auth finds no account for a returning user:

```ts
// Before (Auth.js)
import { FirestoreAdapter } from "@auth/firebase-adapter";

// After (Better Auth)
import { firestoreAdapter } from "better-auth-firestore";

export const auth = betterAuth({
  database: firestoreAdapter({ firestore }),
  account: {
    fields: {
      accountId: "providerAccountId",
      providerId: "provider",
      accessToken: "access_token",
      refreshToken: "refresh_token",
      idToken: "id_token",
    },
  },
  session: {
    fields: { token: "sessionToken", expiresAt: "expires" },
  },
});
```

The data stays where it is. Before switching, make `emailVerified` a boolean: Auth.js stored a date or `null`, and Better Auth's magic-link and email-OTP sign-in delete the OAuth links of a user whose email isn't verified. Use Better Auth 1.6 or 1.7.3+, and check that each provider's stored `provider` and `providerAccountId` are what Better Auth's provider returns (they differ for Microsoft Entra ID). Every user signs in once after the switch (Auth.js session cookies don't carry over), so delete the old session documents. Details: [Migrating from Auth.js](https://github.com/yultyyev/better-auth-firestore/blob/main/docs/migrating-from-authjs.md).

---

## Using with the Firebase Auth plugin

To also use Firebase Authentication (Phone OTP, Google Sign-In, Email/Password), combine with `better-auth-firebase-auth`:

```ts
import { firestoreAdapter } from "better-auth-firestore";
import { firebaseAuthPlugin } from "better-auth-firebase-auth/server";

export const auth = betterAuth({
  database: firestoreAdapter({ firestore }),
  plugins: [firebaseAuthPlugin({ firebaseAdminAuth: getAuth() })],
});
```

---

## Firestore Emulator (local development & tests)

```bash
# Start emulator
docker run -d --rm -p 8080:8080 google/cloud-sdk:emulators \
  gcloud beta emulators firestore start --host-port=0.0.0.0:8080

# Set env and start dev server
FIRESTORE_EMULATOR_HOST=localhost:8080 pnpm dev

# Run tests
FIRESTORE_EMULATOR_HOST=localhost:8080 pnpm vitest run
```

No credentials or service account needed when using the emulator.

---

## Runtime support

| Runtime | Supported |
|---|---|
| Node 22+ | ✅ Required (LTS+). ESM build; `require()` needs Node 22.12+ |
| Next.js on Vercel (Node.js runtime) | ✅ Recommended |
| NestJS (Better Auth mounted with `@thallesp/nestjs-better-auth`) | ✅ |
| Expo / React Native (the app calls a Better Auth server on Node.js with `expo()` and this adapter) | ✅ Server only: never import the adapter or `firebase-admin` in the app (see [examples/expo](https://github.com/yultyyev/better-auth-firebase-auth/tree/main/examples/expo)) |
| Cloud Functions / Cloud Run | ✅ Default credentials, no key. Behind Firebase Hosting, name the session cookie `__session` with `advanced.useSecureCookies: false` (Hosting strips every other cookie) and read the client IP from `fastly-client-ip` (`advanced.ipAddress.ipAddressHeaders`) so rate limiting tells visitors apart (see [examples/cloud-functions](https://github.com/yultyyev/better-auth-firestore/tree/main/examples/cloud-functions)) |
| Vercel Edge Runtime (`runtime = 'edge'`) | ❌ Admin SDK requires Node.js |
| Cloudflare Workers | ❌ Admin SDK requires Node.js |

**Note:** Vercel deploys work fine — the restriction is only when you explicitly opt into the Edge Runtime (`export const runtime = 'edge'`). The default Node.js serverless runtime on Vercel is fully supported.

---

## Common mistakes

- **`The query requires an index` on verification tokens** — You're on a version older than v1.1. Upgrade `better-auth-firestore`; the adapter now sorts filtered queries in memory and needs no composite index.
- **`The query requires an index` on `rateLimit`** — You're on a version older than v1.3. Upgrade; the native `incrementOne` needs no composite index. Do not create the index.
- **`Adapter "firestore" must implement incrementOne`** — Better Auth 1.7 with an adapter older than v1.3. Upgrade `better-auth-firestore`.
- **Existing users can't sign in after moving to Better Auth 1.7.0–1.7.2** — The `account.issuer` backfill was not run (the server log shows a `[better-auth-firestore]` warning with the command). Upgrade Better Auth to 1.7.3+, or run `npx better-auth-firestore backfill-account-issuers --apply` (see above).
- **Only the social users can't sign in, and the backfill reports nothing to do** — You ran the backfill on adapter v1.3.0, which stamped `local:oauth:google` instead of `https://accounts.google.com` (same for `apple`/`facebook`/`line`). The field is present but wrong, so the startup warning stays silent. Upgrade the adapter and re-run `backfill-account-issuers --apply`; it repairs those documents.
- **`is not a valid Firestore document id` on create** — A custom `advanced.database.generateId` (or an explicit `id`) returned an id Firestore cannot store: one with `/`, `.` or `..`, `__.*__` (imported Datastore numeric ids `__id<n>__` are fine), or more than 1,500 bytes. Return ids that follow [Firestore's rules](https://firebase.google.com/docs/firestore/quotas#collections_documents_and_fields). A lookup by such an id matches nothing.
- **`value for <field> is too large to be used in a query`** — A lookup by a string of 1,500 bytes or more (a long email or token a client sent) reached Firestore. Upgrade `better-auth-firestore`; current versions compare such values in memory.
- **`Cannot use "undefined" as a Firestore value (found in field "<field>.<key>")`** — A `json` field (an `additionalFields` entry, or a plugin's metadata) was written with an `undefined` property inside it. Upgrade `better-auth-firestore`; current versions store it the way `JSON.stringify` would (the property dropped, an `undefined` array element as `null`). Setting `ignoreUndefinedProperties` on the Firestore instance is not needed.
- **`10 ABORTED: Aborted due to cross-transaction contention` on rate-limited routes** — `rateLimit.storage: "database"` updates one Firestore document per key (client IP and path) in a transaction per request, and Firestore runs those one at a time, so a burst on one key times out after about 13 s. It fails closed. Set `advanced.ipAddress.ipAddressHeaders` so clients behind a proxy don't share a key, and use `secondaryStorage` (Redis, Upstash) or `"memory"` for keys that see bursts.
- **FIREBASE_PRIVATE_KEY with literal `\n`** — Always call `.replace(/\\n/g, "\n")` on the key before passing to `cert()`.
- **Using at edge runtime** — Firebase Admin SDK does not run on Vercel Edge or Cloudflare Workers. Use Node.js runtimes only.
- **`npm error 404` on `@yultyyev/better-auth-firestore`** — The scoped package was unpublished from npm (2026-08). Switch the dependency and import path to `better-auth-firestore`; the API is identical.

---

## Reporting issues

If behavior still looks like a library bug after checking the mistakes above:

1. First confirm the project is on the **latest version** — many reports (e.g. the composite-index error) are already fixed.
2. Only file an issue when the **user explicitly asks** — never open one autonomously.
3. **Redact secrets and PII** before filing: Firebase project IDs, `FIREBASE_PRIVATE_KEY`, tokens, and any `create_composite` index URL (it encodes the project path). Include the package version and a minimal repro instead.

Issues: https://github.com/yultyyev/better-auth-firestore/issues
