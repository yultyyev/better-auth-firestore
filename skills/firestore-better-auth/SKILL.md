---
name: firestore-better-auth
description: >-
  Set up Firestore as the database for Better Auth with better-auth-firestore,
  an adapter on the Firebase Admin SDK, so no Postgres or other SQL database is
  needed. Use when the user wants to add Better Auth to a Firebase or Firestore
  app; find a Firebase adapter for Better Auth; store Better Auth users,
  sessions, accounts and verification tokens in Firestore; use Better Auth with
  Firebase Authentication (phone OTP, Google, email/password); move from
  Auth.js / NextAuth and @auth/firebase-adapter to Better Auth, or choose
  between them; run Better Auth with Firestore on Next.js, NestJS, Express,
  Node.js, Firebase Cloud Functions or as the server for an Expo / React Native
  app; test against the Firestore emulator; upgrade to Better Auth 1.7; or fix
  FIREBASE_PRIVATE_KEY, "query requires an index" or incrementOne errors.
license: MIT
compatibility: Requires Node.js 22+. The Firebase Admin SDK does not run on edge runtimes or in a React Native app.
metadata:
  version: "1.2.0"
  homepage: https://github.com/yultyyev/better-auth-firestore
  install: npx skills add yultyyev/better-auth-firestore
---

# Firestore Adapter for Better Auth

`better-auth-firestore` is the Firestore database adapter for [Better Auth](https://better-auth.com). It stores users, sessions, accounts, and verification tokens in Firestore using the Firebase Admin SDK.

**Package:** `better-auth-firestore` — [GitHub](https://github.com/yultyyev/better-auth-firestore) · [npm](https://www.npmjs.com/package/better-auth-firestore)

---

## Set up

Look at the project first:

- **It holds Auth.js / NextAuth data:** keep its collections and read [the migration section](#migration-from-authjs--nextauth-firebase-adapter) before switching the adapter.
- **It has a `users`, `accounts` or `sessions` collection of its own (not Auth.js's):** give Better Auth other names, for example `collections: { users: "auth_users" }`, so the two don't share documents.
- **It already initializes `firebase-admin`:** pass that app's Firestore to the adapter (`firestoreAdapter({ firestore: getFirestore(app) })`) instead of creating a second app in step 3. The adapter needs `firebase-admin` 13 or later.
- **It signs users in with Firebase Authentication:** add [the Firebase Auth plugin](#using-with-the-firebase-auth-plugin) to keep that sign-in.
- **It has no server:** Better Auth needs one on Node.js, such as Next.js route handlers or a Cloud Function. The adapter can't run in the browser or in a mobile app.

### 1. Install

Use the project's package manager:

```bash
pnpm add better-auth-firestore firebase-admin better-auth
```

### 2. Set the environment variables

```bash
BETTER_AUTH_SECRET=   # openssl rand -base64 32
BETTER_AUTH_URL=http://localhost:3000
FIREBASE_PROJECT_ID=your-project-id
FIREBASE_CLIENT_EMAIL=firebase-adminsdk@your-project.iam.gserviceaccount.com
FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
```

Skip the `FIREBASE_*` values on Cloud Functions and Cloud Run, which have default credentials, and in a project that already initializes `firebase-admin`. Otherwise they come from a service account key: Firebase console → Project settings → Service accounts → Generate new private key. The user creates that key. Keep it out of git and out of client code.

### 3. Create the auth instance

```ts
// lib/auth.ts (server only)
import { betterAuth } from "better-auth";
import { firestoreAdapter, initFirestore } from "better-auth-firestore";
import { cert } from "firebase-admin/app";

const firestore = initFirestore({
  // The emulator needs no key, and cert() throws without one.
  ...(process.env.FIRESTORE_EMULATOR_HOST
    ? {}
    : {
        credential: cert({
          projectId: process.env.FIREBASE_PROJECT_ID!,
          clientEmail: process.env.FIREBASE_CLIENT_EMAIL!,
          // Env vars often hold the key with literal \n: turn them into newlines.
          privateKey: process.env.FIREBASE_PRIVATE_KEY!.replace(/\\n/g, "\n"),
        }),
      }),
  projectId: process.env.FIREBASE_PROJECT_ID!,
  name: "better-auth",
});

export const auth = betterAuth({
  database: firestoreAdapter({ firestore }),
  emailAndPassword: { enabled: true }, // or the sign-in methods the app needs
});
```

On Cloud Functions and Cloud Run, use the default credentials instead of a key:

```ts
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

const firestore = getFirestore(initializeApp());
```

### 4. Mount the routes

Next.js App Router:

```ts
// app/api/auth/[...all]/route.ts
import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "@/lib/auth";

export const { GET, POST } = toNextJsHandler(auth);
```

Don't set `export const runtime = "edge"` on this route or on any other that imports `auth`. For other servers, see the README's recipes for [Firebase Cloud Functions](https://github.com/yultyyev/better-auth-firestore#usage-with-firebase-cloud-functions), [NestJS](https://github.com/yultyyev/better-auth-firestore#usage-with-nestjs) and [Expo](https://github.com/yultyyev/better-auth-firestore#usage-with-expo-react-native).

### 5. Check it

- Sign up once on the [emulator](#firestore-emulator-local-development--tests) or a development project, then look for the new documents in `users`, `accounts` and `sessions`:

  ```bash
  curl -X POST "http://localhost:3000/api/auth/sign-up/email" -H "Content-Type: application/json" \
    -d '{"name":"Test","email":"test@example.com","password":"password1234"}'
  ```

- The Admin SDK bypasses Firestore security rules. Make sure no rule, including a `{document=**}` wildcard, lets clients read or write the auth collections. A deny rule doesn't override a wildcard that allows access, so narrow the wildcard itself, and leave the project's other rules in place.

---

## Options

| Option | Type | Default | Description |
|---|---|---|---|
| `firestore` | `Firestore` | `getFirestore()` | Firebase Admin Firestore instance |
| `namingStrategy` | `"default" \| "snake_case"` | `"default"` | Collection naming convention |
| `collections` | `object` | see below | Override individual collection names |
| `debugLogs` | `boolean \| DBAdapterDebugLogOption` | `false` | Enable verbose query logging |
| `migrationChecks` | `boolean` | `true` | On Better Auth 1.7.0–1.7.2, warn once at startup when account documents lack `issuer` |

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

Better Auth 1.7 needs adapter **v1.3+** (it made `incrementOne` a required adapter method; older adapters throw `Adapter "firestore" must implement incrementOne for atomic guarded counter updates` on rate limiting, organization invitations, device authorization, and two-factor). v1.3 also works with Better Auth 1.6, so upgrade the adapter first. Better Auth 1.7.22+ needs adapter **v1.3.4+**: older ones miss "field is null" lookups, so the OAuth provider asks for consent every time and refresh-token rotation fails.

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

## Migration from Auth.js / NextAuth Firebase adapter

Auth.js is now maintained by the Better Auth team, which [recommends Better Auth for new projects](https://www.better-auth.com/blog/authjs-joins-better-auth).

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

To also use Firebase Authentication (Phone OTP, Google Sign-In, Email/Password), combine with `better-auth-firebase-auth` (`pnpm add better-auth-firebase-auth firebase`):

```ts
import { firebaseAuthPlugin } from "better-auth-firebase-auth/server";
import { getApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

export const auth = betterAuth({
  database: firestoreAdapter({ firestore }),
  // The app that step 3 named "better-auth"; getAuth() alone throws when there
  // is no default app. If you passed your own app's Firestore, use getAuth(app).
  plugins: [firebaseAuthPlugin({ firebaseAdminAuth: getAuth(getApp("better-auth")) })],
});
```

That package has its own skill for the sign-in flows: `npx skills add yultyyev/better-auth-firebase-auth`.

---

## Firestore Emulator (local development & tests)

```bash
# Start emulator
docker run -d --rm -p 8080:8080 google/cloud-sdk:emulators \
  gcloud beta emulators firestore start --host-port=0.0.0.0:8080

# Start the app against it. Any project id works; the emulator needs one.
FIRESTORE_EMULATOR_HOST=localhost:8080 FIREBASE_PROJECT_ID=demo-app pnpm dev
```

No service account is needed. Leave `credential` out as step 3 does: `cert()` throws when the `FIREBASE_*` variables are missing.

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
