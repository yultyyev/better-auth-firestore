# better-auth-firestore: the Firestore (Firebase) adapter for Better Auth

[![npm version](https://img.shields.io/npm/v/better-auth-firestore.svg)](https://www.npmjs.com/package/better-auth-firestore)
[![npm weekly downloads](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fapi.npmjs.org%2Fdownloads%2Fpoint%2Flast-week%2Fbetter-auth-firestore&query=%24.downloads&label=npm&labelColor=CB3837&color=CB3837&logo=npm&logoColor=white)](https://www.npmjs.com/package/better-auth-firestore)
[![CI](https://github.com/yultyyev/better-auth-firestore/actions/workflows/release.yml/badge.svg)](https://github.com/yultyyev/better-auth-firestore/actions)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
[![skills.sh](https://skills.sh/b/yultyyev/better-auth-firestore)](https://skills.sh/yultyyev/better-auth-firestore)

**Use Firestore as the database for [Better Auth](https://www.better-auth.com).** `better-auth-firestore` is a Better Auth database adapter that stores users, sessions, accounts and verification tokens in your Firebase project's Firestore through the Firebase Admin SDK, so a Firebase app can add Better Auth without running a second database such as Postgres, MySQL or MongoDB.

- **Sign in with Firebase Authentication too:** pair it with [`better-auth-firebase-auth`](https://github.com/yultyyev/better-auth-firebase-auth) for phone (SMS) OTP, Google and email/password sign-in through Firebase. This package stores the data; that one signs users in. See [Use with Firebase Authentication](#use-with-firebase-authentication).
- **Coming from Auth.js / NextAuth:** a drop-in replacement for the Auth.js Firebase adapter, with the same collection names and field shapes, so existing Firestore data needs no migration.
- **Install:** `pnpm add better-auth-firestore firebase-admin better-auth`
- **Docs:** [Quickstart](#quick-start) • [Options](#options) • [Better Auth 1.7 upgrade](#upgrading-to-better-auth-17) • [Migration](#migration-from-authjsnextauth) • [Emulator](#using-the-firestore-emulator)
- **Examples:** [`/examples/nextjs`](./examples/nextjs) is a complete Next.js App Router app; [`/examples/cloud-functions`](./examples/cloud-functions) runs Better Auth on Express in a Firebase Cloud Function behind Firebase Hosting
- **AI skill:** [`firestore-better-auth` on skills.sh](https://skills.sh/yultyyev/better-auth-firestore/firestore-better-auth) for Cursor, Claude Code, Codex & 70+ agents — `npx skills add yultyyev/better-auth-firestore` • [llms.txt](./llms.txt)

> *"Use Firestore as the database for my Better Auth app."*
>
> With the [agent skill](#set-it-up-with-your-ai-agent) installed, Claude Code, Cursor or Codex follows it: installs the packages, sets up Firebase Admin credentials (including the `FIREBASE_PRIVATE_KEY` newline fix), adds `firestoreAdapter` to `betterAuth()`, and keeps the auth routes off the Edge runtime.

---

## Use with Firebase Authentication

For Firebase Authentication integration with Better Auth, see **[better-auth-firebase-auth](https://github.com/yultyyev/better-auth-firebase-auth)**. It provides:

- Firebase Phone Authentication (SMS OTP) — no Twilio required
- Google Sign-In via Firebase OAuth flow
- Email/Password sign-in and password reset via Firebase
- Full TypeScript support with separate server/client entry points

Use `better-auth-firebase-auth` for authentication and `better-auth-firestore` for data storage. They are designed to be used together:

```ts
import { firestoreAdapter } from "better-auth-firestore";
import { firebaseAuthPlugin } from "better-auth-firebase-auth/server";

export const auth = betterAuth({
  database: firestoreAdapter({ firestore }),
  plugins: [firebaseAuthPlugin({ firebaseAdminAuth: getAuth() })],
});
```

---

## Installation

# npm

```bash
npm install better-auth-firestore firebase-admin better-auth
```

# pnpm

```bash
pnpm add better-auth-firestore firebase-admin better-auth
```

# yarn

```bash
yarn add better-auth-firestore firebase-admin better-auth
```

# bun

```bash
bun add better-auth-firestore firebase-admin better-auth
```

### Minimal usage

```ts
import { firestoreAdapter } from "better-auth-firestore";
import { betterAuth } from "better-auth";
import { getFirestore } from "firebase-admin/firestore";

export const auth = betterAuth({
  database: firestoreAdapter({ firestore: getFirestore() })
});
```

## Quick start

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
	// ... your Better Auth options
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

## Set it up with your AI agent

Install the [agent skill](https://skills.sh/yultyyev/better-auth-firestore/firestore-better-auth) once, and Claude Code, Cursor, Codex, Copilot, Windsurf and [70+ other agents](https://skills.sh) can set the adapter up from a plain request:

```bash
npx skills add yultyyev/better-auth-firestore
```

Then paste one of these prompts:

```text
Use Firestore as the database for my Better Auth app.
```

```text
Add Better Auth to my Firebase app without Postgres.
```

```text
Move my Auth.js / NextAuth Firebase adapter setup to Better Auth with Firestore.
```

```text
Set up the Firestore emulator for Better Auth local development and tests.
```

```text
Fix the FIREBASE_PRIVATE_KEY error in my Better Auth Firestore setup.
```

## Firebase Setup

### 1. Create a new Firebase project

1. Go to [Firebase Console](https://console.firebase.google.com/)
2. Click "Add project" or "Create a project"
3. Enter a project name and follow the setup wizard

### 2. Create Firestore Database

1. In your Firebase project, go to **Build** → **Firestore Database**
2. Click "Create database"
3. Choose your preferred security rules mode (you can update rules later)
4. Select a location for your database

### 3. Firestore Index (Optional)

> **No composite index is required.** As of v1.1, the adapter sorts filtered queries — including verification-token lookups — in memory, so Firestore's automatic single-field indexes are sufficient. As of v1.3 that includes `rateLimit.storage: "database"`: the adapter implements Better Auth's `incrementOne` natively and evaluates the limiter's range guards in memory inside a Firestore transaction, so only an equality filter on `key` ever reaches Firestore.
>
> An unfiltered `findMany` sorted by a field that some documents lack (for example the admin plugin's `listUsers` sorted by `image`) returns every document, missing values first when ascending: Firestore's `orderBy` would drop those documents, so the adapter checks with two `count()` aggregations and sorts such queries in memory.
>
> **Long values:** Firestore [indexes only the first 1,500 bytes](https://firebase.google.com/docs/firestore/quotas#indexes) of a string, and a query value of 1,500 bytes or more fails on the emulator (`value for … is too large to be used in a query`). The adapter never sends one. A lookup by a longer value (a long email or token a client sent) reads the documents that share the start of the value (up to 1,498 bytes) and compares the whole value in memory.

If you're upgrading from an earlier version that required composite indexes — on the verification collection (`identifier` ASC, `createdAt` DESC, before v1.1) or on `rateLimit` (`key`/`lastRequest` and `key`/`count`/`lastRequest`, before v1.3) — you can safely leave them in place or delete them; the adapter no longer depends on either.

The `generateIndexSetupUrl` / `getIndexConfig` helpers and the bundled `firestore.indexes.json` are still exported for advanced setups (for example, if you run your own `where` + `orderBy` queries directly against the verification collection outside the adapter). They default to the `verificationTokens` collection; pass `"verification_tokens"` when using the snake_case naming strategy, or your custom collection name.

### 4. Generate Service Account Key

1. Go to **Project Settings** (gear icon) → **Service Accounts**
2. Under "Firebase Admin SDK", click **"Generate new private key"**
3. Download the JSON file (keep it secure - never commit it to version control)

### 5. Extract Environment Variables

From the downloaded service account JSON file, extract these values:

- `project_id` → `FIREBASE_PROJECT_ID`
- `client_email` → `FIREBASE_CLIENT_EMAIL`
- `private_key` → `FIREBASE_PRIVATE_KEY` (requires newline replacement - see [Troubleshooting](#troubleshooting))

**Alternative:** You can use the JSON file directly by setting `GOOGLE_APPLICATION_CREDENTIALS` environment variable to the path of your service account JSON file.

### 6. (Optional) Set up Security Rules

The adapter uses the Firebase Admin SDK (server-side), so Firestore security rules should deny direct client access. See [Firestore Security Rules](#firestore-security-rules) below.

## Environment Variables

Required environment variables:

- `FIREBASE_PROJECT_ID` - Your Firebase project ID
- `FIREBASE_CLIENT_EMAIL` - Service account email from the JSON file
- `FIREBASE_PRIVATE_KEY` - Service account private key (with newlines properly escaped)

**Note:** The `FIREBASE_PRIVATE_KEY` often contains literal `\n` characters in environment variables. See [Troubleshooting](#troubleshooting) for how to handle this.

## Options

```ts
firestoreAdapter({
	firestore?: Firestore;
	namingStrategy?: "default" | "snake_case";
	collections?: { users?: string; sessions?: string; accounts?: string; verificationTokens?: string };
	debugLogs?: boolean | DBAdapterDebugLogOption;
	migrationChecks?: boolean; // default true — see "Upgrading to Better Auth 1.7"
});
```

**Default collection names:**
- `users`: "users"
- `sessions`: "sessions"
- `accounts`: "accounts"
- `verificationTokens`: "verification_tokens" (snake_case) or "verificationTokens" (default)

**Custom model names:** a Better Auth `modelName` (for example `user: { modelName: "app_users" }`, or a plugin model) names the Firestore collection directly and takes precedence over `collections`. The mapping is applied consistently, including for operations Better Auth runs inside `adapter.transaction` (such as sign-up).

### Debug logging

```ts
firestoreAdapter({
  firestore,
  debugLogs: true, // Enable verbose logging
});
```

## Compatibility

### Better Auth versions

| Better Auth | Status | Notes |
|---|---|---|
| `^1.7.0` | ✅ Recommended | Requires adapter v1.3+ (native `incrementOne`). Use 1.7.3 or later; deployments on 1.7.0–1.7.2 must run the [account issuer backfill](#upgrading-to-better-auth-17) first. CI tests the pinned 1.7 release and the newest one on npm. |
| `^1.6.0` | ✅ Supported | Tested in CI alongside 1.7; the same adapter release works with both. |
| `< 1.6` | ⚠️ Not covered by CI | Pin an older adapter release (≤ v1.2) if you need one. |

> **For older projects:** if your app still uses older Better Auth patterns (`createAuth` + `adapter`), this adapter remains compatible, but new projects should use `betterAuth` + `database`.

### TypeScript versions

| TypeScript | Status | Notes |
|---|---|---|
| `7.x` | ✅ Supported | Native compiler. Produces byte-identical declarations to 5.x/6.x. |
| `6.x` | ✅ Supported | Drop-in — no config changes required. |
| `5.x` | ✅ Supported | Minimum supported version is `5.0`; used for the published build. |

Every version above is exercised in CI (typecheck + build). TypeScript is an
**optional** peer dependency, so JavaScript-only projects never install it.

### Runtime compatibility

| Runtime | Supported | Notes |
|---|---|---|
| Node 22+ | ✅ | Required (active LTS and newer). `import` works throughout; `require()` needs 22.12+ — see below. |
| Next.js on Vercel (Node.js runtime) | ✅ | Default serverless runtime — fully supported |
| NestJS | ✅ | Mount Better Auth with `@thallesp/nestjs-better-auth` — see [Usage with NestJS](#usage-with-nestjs) |
| Expo / React Native | ✅ server only | The app calls a Better Auth server on Node.js that uses this adapter; never import the adapter in the app — see [Usage with Expo](#usage-with-expo-react-native) |
| Cloud Functions / Cloud Run | ✅ | Default credentials, no key. Behind Firebase Hosting, name the session cookie `__session`: see [the recipe](#usage-with-firebase-cloud-functions) |
| Vercel Edge Runtime (`runtime = 'edge'`) | ❌ | Firebase Admin SDK requires Node.js |
| Cloudflare Workers | ❌ | Firebase Admin SDK requires Node.js |

> **Vercel works.** The ❌ above applies only if you explicitly set `export const runtime = 'edge'` on a route. The default Node.js serverless runtime on Vercel is fully supported.

> **ESM and CommonJS.** The package ships a single ESM build. `import` works on any supported Node. `require("better-auth-firestore")` relies on Node's `require(esm)`, unflagged since **22.12** — so CommonJS callers (Firebase Cloud Functions and friends) need 22.12 or newer, which every current 22.x LTS release satisfies. TypeScript projects that emit CommonJS need `"module": "nodenext"` — the older `"node16"` setting predates `require(esm)` and reports [TS1479](https://typescript.tv/errors/#ts1479).

## Collections & Data Shape

The adapter maintains the same data shape as Auth.js/NextAuth for seamless migration:

| Collection | Typical fields |
|---|---|
| `users` | `id`, `email`, `name`, `image`, `createdAt`, `updatedAt` |
| `accounts` | `provider`, `providerAccountId`, `userId`, `access_token`, `refresh_token` |
| `sessions` | `sessionToken`, `userId`, `expires` |
| `verificationTokens` | `identifier`, `token`, `expires` |

> **Defaults:** Collections default to `users`, `sessions`, `accounts`, `verification_tokens` (snake_case) / `verificationTokens` (default). See [Options](#options) to customize collection names.
>
> **Document ids:** A row's `id` is its Firestore document id, so it follows [Firestore's rules](https://firebase.google.com/docs/firestore/quotas#collections_documents_and_fields): no `/`, not `.` or `..`, not `__.*__` (except `__id<n>__`, an imported Datastore numeric id), at most 1,500 bytes. A lookup by an id that breaks them (an invitation id a client sent, say) matches nothing, and creating a row with one fails with `is not a valid Firestore document id`. A custom `advanced.database.generateId` must return ids that follow the rules.
>
> **`undefined` in json fields:** A `json` field (an `additionalFields` entry, or a plugin's metadata) is stored as a Firestore map. `undefined` inside it is stored the way `JSON.stringify` would: an `undefined` property is dropped and an `undefined` array element becomes `null`. The Admin SDK would otherwise reject the write, unless the app set `ignoreUndefinedProperties`.
>
> **Note:** No composite index is required. Verification-token lookups are sorted in memory. See [Firebase Setup - Step 3](#3-firestore-index-optional) for details.

### Minimal Firestore Security Rules (server/admin only)

Since this adapter uses the Firebase Admin SDK (server-side), Firestore security rules should deny direct client access:

```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} {
      allow read, write: if false;
    }
  }
}
```

## Better Auth Firestore adapter vs Auth.js Firebase adapter

| | `better-auth-firestore` | `@auth/firebase-adapter` (Auth.js) |
|---|---|---|
| **Framework** | Better Auth | Auth.js (NextAuth) |
| **Status** | Active; CI tests Better Auth 1.6 and 1.7 | Maintained by the Better Auth team, which recommends Better Auth for new projects ([announcement](https://www.better-auth.com/blog/authjs-joins-better-auth)) |
| **Storage** | Firestore through the Firebase Admin SDK | Firestore through the Firebase Admin SDK |
| **Default collections** | `users`, `sessions`, `accounts`, `verificationTokens` | `users`, `sessions`, `accounts`, `verificationTokens` |

This adapter is the Better Auth-native solution for Firestore users, recommended for new projects.

## Migration from Scoped Package

The scoped package `@yultyyev/better-auth-firestore` was unpublished from npm in August 2026 (it had been deprecated since January). Projects that still reference it keep working from their installed `node_modules`, but any fresh install — a new machine, CI, `rm -rf node_modules` — fails with `404 Not Found`. The fix is a rename; the API is identical:

1. **Update package name in your dependencies:**
   ```bash
   npm uninstall @yultyyev/better-auth-firestore
   npm install better-auth-firestore
   # or
   pnpm remove @yultyyev/better-auth-firestore
   pnpm add better-auth-firestore
   ```

2. **Update import statements:**
   ```ts
   // Before
   import { firestoreAdapter } from "@yultyyev/better-auth-firestore";
   
   // After
   import { firestoreAdapter } from "better-auth-firestore";
   ```

That's it! The API is identical, so no code changes are needed beyond the import path.

## Upgrading to Better Auth 1.7

**Starting a new app?** Use Better Auth 1.7.3 or later. Nothing in this section applies to you.

Better Auth 1.7 changed how accounts are identified and what it requires from database adapters. Two things matter for Firestore users — read the official [1.7 upgrade guide](https://better-auth.com/docs/guides/1-7-upgrade-guide) for everything else (OAuth provider, SSO, SCIM, MCP, …).

**1. Adapter v1.3+ is required.** 1.7 made `incrementOne` a mandatory adapter method and removed the fallback earlier versions relied on. With adapter ≤ v1.2 on Better Auth 1.7, sign-in still works but every feature built on atomic counters throws `Adapter "firestore" must implement incrementOne` — database-backed rate limiting, organization invitations and team seats, device authorization, and two-factor lockout. v1.3 implements it natively and also works with 1.6, so upgrade the adapter first, independently of Better Auth. **Better Auth 1.7.22 and later need adapter v1.3.4+.** They look records up by "field is null", which earlier adapters never match for a field that was simply not set: the OAuth provider asks for consent again on every authorization, and refresh-token rotation fails. Consuming a verification value (password reset, magic links, authorization codes) also deletes older ones with an `id !=` filter that earlier adapters sent to Firestore as a field query needing a composite index.

**2. On 1.7.0–1.7.2 only, existing account documents need an `issuer`.** Better Auth 1.7.3 went back to identifying accounts by `(providerId, accountId)`, as 1.6 did, so on 1.7.3 or later there is nothing to migrate: upgrade straight to the latest 1.7 and skip this step. If you already backfilled, nothing needs undoing. The official guide's [cleanup for 1.7.0–1.7.2 databases](https://better-auth.com/docs/guides/1-7-upgrade-guide#account-identity-keeps-the-provider-key) relaxes a SQL `NOT NULL` column and unique index that Firestore never had, and 1.7.3+ ignores the extra field.

1.7.0–1.7.2 identify an account by the pair `(issuer, accountId)` and store `issuer` on every new account. Documents written by earlier versions don't have it, so after upgrading, those releases can't find them — **existing users can no longer sign in** until the field is backfilled. SQL users get this from `npx auth migrate`; Firestore has no migration runner, so the adapter ships the migration as one command. Run it with the same credentials your app uses (`GOOGLE_APPLICATION_CREDENTIALS`, the `FIREBASE_*` variables from [Environment Variables](#environment-variables), or `--service-account key.json`):

```bash
npx better-auth-firestore backfill-account-issuers            # dry run: prints the report, writes nothing
npx better-auth-firestore backfill-account-issuers --apply    # writes, with authentication writes paused
```

Add `--collection` / `--naming-strategy snake_case` if you customised the adapter, and `--issuer <providerId>=<url>` for a provider whose real issuer the backfill can't determine on its own — the built-in `cognito`, `paybin`, and `microsoft` (Entra ID) providers, and the fixed-id generic-OAuth helpers `okta`, `auth0`, `keycloak`, and `microsoft-entra-id`, whose issuer depends on how they're configured or on the live token. Those are reported as unresolved (exit status 1) until you supply one, rather than stamped with a value that may be wrong. `google`, `apple`, `facebook`, and `line` publish a fixed real issuer and resolve automatically; every other built-in social provider gets the synthetic `local:oauth:<providerId>` form 1.7 assigns when a provider has none of its own. (`slack` is ambiguous — the built-in social provider has no issuer, the generic-OAuth helper uses `https://slack.com`; it defaults to the synthetic form, so pass `--issuer slack=https://slack.com` if you use the helper.) `--help` lists everything.

> **Already ran this on adapter v1.3.0?** That release stamped `local:oauth:google` instead of the real `https://accounts.google.com` (and likewise for `apple`, `facebook`, and `line`), so those users still can't sign in even though the field is set — and because the field *is* set, the startup warning stays silent and a re-run of the old command reported nothing to do. Upgrade the adapter and run the backfill again: it detects that exact wrong value, repairs it, and lists the affected documents as `wrong issuers left by the v1.3.0 backfill`. Deliberate issuers you supplied yourself are never touched. Users who signed in while the issuer was wrong already self-healed — Better Auth linked a fresh, correctly stamped account to their email — which leaves the v1.3.0 row behind as a stale twin. Those are reported separately as superseded and deliberately left alone, because re-stamping them would create a duplicate `(issuer, accountId)`; they're inert on 1.7.0–1.7.2 (which never look the old issuer up), but on 1.7.3+ they share their twin's `(providerId, accountId)`, so delete them when you move to 1.7.3 or later.

The command mirrors 1.7's own rules: `credential` → `local:credential` (and repairs `accountId` to equal `userId`), `siwe` → `local:siwe`, `google`/`apple`/`facebook`/`line` → their real issuer, and every other provider without one of its own → `local:oauth:<encodeURIComponent(providerId)>`. It refuses to guess for providers with a real issuer it can't determine offline — those come back unresolved until you pass `--issuer`. It is idempotent (stamped documents are skipped, apart from the v1.3.0 values noted above, which are repaired), paginates, and exits with status 1 when it finds `(issuer, accountId)` collisions or documents it cannot resolve — 1.7 treats that pair as unique, so resolve those by hand before deploying. The same logic is available programmatically as `backfillAccountIssuers({ firestore, dryRun, issuers, resolveIssuer, … })`.

**If you forget:** the adapter checks on startup and logs a `[better-auth-firestore]` warning with the exact command whenever Better Auth expects `issuer` but account documents lack it (two aggregation reads per process; `migrationChecks: false` disables it).

Run the backfill (dry run, then real) before your first deploy on Better Auth 1.7.0–1.7.2; it ships in v1.3 and is harmless on 1.6 and 1.7.3+. Once you're on v1.3 you can also delete the `rateLimit` composite indexes; see [Firestore Index](#3-firestore-index-optional).

> **Plugin authors:** 1.7 removed `internalAdapter.findOAuthUser(email, accountId, providerId)`. Use `findAccountOwnerByKey`, which takes `{ providerId, accountId }` on 1.7.3+ and `{ issuer, accountId }` on 1.7.0–1.7.2 (where `linkAccount` / `createOAuthUser` also need `issuer`). If you use [`better-auth-firebase-auth`](https://github.com/yultyyev/better-auth-firebase-auth), upgrade it to [v2.2.2 or later](https://github.com/yultyyev/better-auth-firebase-auth/releases/tag/v2.2.2) — earlier releases fail every sign-in on 1.7 (v2.2.0 and v2.2.1 handle only 1.7.0–1.7.2). One build supports Better Auth 1.5–1.7, and it ships `npx better-auth-firebase-auth backfill-account-issuers` for 1.7.0–1.7.2. Its `providerId: "firebase"` account documents are already covered by the backfill above: the default rule stamps them `local:oauth:firebase`, exactly the issuer that plugin uses.

## Migration from Auth.js/NextAuth

> **For complete migration steps**, see the [Better Auth NextAuth Migration Guide](https://www.better-auth.com/docs/guides/next-auth-migration-guide), which covers route handlers, client setup, and server-side session handling.

### Adapter-Specific Migration

This adapter uses the same default collection names and field names as Auth.js Firebase adapter, making it a **drop-in replacement** for the database adapter portion of your migration:

- **Collection names:** `users`, `sessions`, `accounts`, `verificationTokens` (same as Auth.js)
- **Field names:** `sessionToken`, `userId`, `providerAccountId`, etc. (same as Auth.js)
- **Data shape:** Identical, so no data migration scripts needed

Simply replace your Auth.js Firebase adapter with this one:

```ts
// Before (Auth.js)
import { FirestoreAdapter } from "@auth/firebase-adapter";

// After (Better Auth)
import { firestoreAdapter } from "better-auth-firestore";

// Same Firestore instance, same collections, same data shape
export const auth = betterAuth({
  database: firestoreAdapter({ firestore }),
});
```

If you were using custom collection names with Auth.js, you can override them:

```ts
firestoreAdapter({
	firestore,
	collections: {
		accounts: "authjs_accounts", // or whatever custom names you were using
		// ... other overrides
	},
});
```

## Recipes

### Use snake_case collections

```ts
firestoreAdapter({
  firestore,
  namingStrategy: "snake_case",
});
```

### Keep Auth.js collection names (no data migration)

```ts
firestoreAdapter({
  firestore,
  collections: {
    accounts: "accounts", // or your custom collection names
    // ... other overrides
  },
});
```

### Usage with Next.js (App Router)

```ts
// app/api/auth/[...all]/route.ts
import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "@/lib/auth";

export const { GET, POST } = toNextJsHandler(auth);
```

### Usage with Firebase Cloud Functions

Better Auth's Express integration inside a 2nd-gen `onRequest` function, served through a Firebase Hosting rewrite of `/api/**`:

```ts
// src/index.ts
import { betterAuth } from "better-auth";
import { toNodeHandler } from "better-auth/node";
import { firestoreAdapter } from "better-auth-firestore";
import express from "express";
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { onInit } from "firebase-functions/v2/core";
import { onRequest } from "firebase-functions/v2/https";
import { defineSecret } from "firebase-functions/params";

const betterAuthSecret = defineSecret("BETTER_AUTH_SECRET");

let handler: ReturnType<typeof toNodeHandler>;
// Secrets exist only at runtime: build Better Auth before the first request,
// not when the Firebase CLI loads this file to deploy it.
onInit(() => {
  const baseURL = process.env.BETTER_AUTH_URL; // the Hosting site
  const auth = betterAuth({
    baseURL,
    // Default credentials from Cloud Functions: no service-account key.
    database: firestoreAdapter({ firestore: getFirestore(initializeApp()) }),
    emailAndPassword: { enabled: true },
    advanced: {
      // Hosting passes only the `__session` cookie to the function. Without
      // useSecureCookies: false, an https baseURL makes it `__Secure-__session`.
      useSecureCookies: false,
      cookies: {
        session_token: {
          name: "__session",
          attributes: { secure: baseURL?.startsWith("https://") ?? true },
        },
      },
      // Behind Hosting, X-Forwarded-For lists a changing Google proxy too, so
      // the rate limiter needs Hosting's Fastly-Client-IP to tell visitors apart.
      ipAddress: { ipAddressHeaders: ["fastly-client-ip", "x-forwarded-for"] },
    },
  });
  handler = toNodeHandler(auth);
});

const app = express();
// No express.json() in front: Cloud Functions has already parsed the body.
app.all("/api/auth/*splat", (req, res) => handler(req, res));

export const api = onRequest({ secrets: [betterAuthSecret] }, app);
```

```jsonc
// firebase.json
"hosting": {
  "rewrites": [{ "source": "/api/**", "function": { "functionId": "api" } }]
}
```

Firebase Hosting strips every cookie except `__session` from requests it rewrites to a function ([docs](https://firebase.google.com/docs/hosting/manage-cache#using_cookies)), so with Better Auth's default cookie name every request after sign-up is signed out. The Hosting emulator forwards all cookies, so that only shows up after deploy. [`examples/cloud-functions`](./examples/cloud-functions) is the full app: emulator setup, deploy steps, what doesn't work behind the rewrite (OAuth `state`, cookie cache), calling the function URL directly, and bearer tokens for a frontend on another origin. CI runs it on the Functions and Hosting emulators.

With pnpm, also add `@google-cloud/functions-framework` to `dependencies`: Cloud Build refuses a pnpm function without it. Pin pnpm with `packageManager` too: Cloud Build otherwise installs the newest pnpm, whose defaults fail the build. Behind Hosting, `X-Forwarded-For` holds the client and a changing Google proxy, so without the `ipAddress` setting above Better Auth's rate limiter can't find the client IP and puts every visitor in one bucket. Hosting sets `Fastly-Client-IP` itself; the function's own URL passes it through as sent, which the example README covers.

### Usage with NestJS

Mount Better Auth with [`@thallesp/nestjs-better-auth`](https://github.com/ThallesP/nestjs-better-auth), the integration Better Auth's [NestJS guide](https://www.better-auth.com/docs/integrations/nestjs) uses, and pass it the Firestore-backed `auth` instance. Turn off Nest's body parser; Better Auth then answers on `/api/auth`.

```ts
// src/main.ts
const app = await NestFactory.create(AppModule, {
  bodyParser: false, // Required for Better Auth
});
```

```ts
// src/app.module.ts
import { Module } from "@nestjs/common";
import { AuthModule } from "@thallesp/nestjs-better-auth";
import { auth } from "./auth.js";

@Module({ imports: [AuthModule.forRoot({ auth })] })
export class AppModule {}
```

[`examples/nestjs`](https://github.com/yultyyev/better-auth-firebase-auth/tree/main/examples/nestjs) in `better-auth-firebase-auth` is a complete NestJS app with this adapter and Firebase sign-in. Its CI test signs in through Nest against the Firebase Auth and Firestore emulators and checks the user, session and account documents.

### Usage with Expo (React Native)

The adapter runs only on the Better Auth server: it needs `firebase-admin`, which doesn't run in a React Native app. The Expo app signs in through a Node.js server whose `betterAuth()` uses `firestoreAdapter`, as Better Auth's [Expo guide](https://www.better-auth.com/docs/integrations/expo) describes for a separate backend.

[`examples/expo`](https://github.com/yultyyev/better-auth-firebase-auth/tree/main/examples/expo) in `better-auth-firebase-auth` is an Expo app with phone sign-in and a separate Node.js server that uses this adapter. Its CI test signs in through that server against the Firebase Auth and Firestore emulators, checks the user, session and account documents, and checks that the app's bundle contains no `firebase-admin`. The Expo-specific setup (the `expo()` plugin, the app's scheme in `trustedOrigins`, the client, phone sign-in) is in that repo's [Expo / React Native](https://github.com/yultyyev/better-auth-firebase-auth#expo--react-native) section.

### Usage in Node.js script

```ts
import { firestoreAdapter } from "better-auth-firestore";
import { betterAuth } from "better-auth";
import { initializeApp, cert } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

const app = initializeApp({
  credential: cert({
    projectId: process.env.FIREBASE_PROJECT_ID,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
    privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, "\n"),
  }),
});

export const auth = betterAuth({
  database: firestoreAdapter({ firestore: getFirestore(app) }),
});
```

## Using the Firestore Emulator

The adapter fully supports the Firestore Emulator for both **local development** and **testing**. When `FIRESTORE_EMULATOR_HOST` is set, the Firebase Admin SDK automatically routes all requests to the emulator instead of production Firestore. Collection names remain unchanged — the adapter uses the same collections in emulator mode as in production.

### Local development

```bash
# 1. Start the emulator
docker run -d --rm \
	--name auth-firestore \
	-p 8080:8080 \
	google/cloud-sdk:emulators gcloud beta emulators firestore start \
	--host-port=0.0.0.0:8080

# 2. Set the env var and start your app
export FIRESTORE_EMULATOR_HOST=localhost:8080
pnpm run dev
```

Or add `FIRESTORE_EMULATOR_HOST=localhost:8080` to your `.env` file (supported by Next.js, Vite, etc.).

> **Note:** No credential or service account setup is needed when using the emulator — the Admin SDK skips authentication automatically.

### Running tests

```bash
export FIRESTORE_EMULATOR_HOST=localhost:8080
pnpm vitest run
```

## Troubleshooting

### Error: `FIREBASE_PRIVATE_KEY` has literal `\n`

**Symptom:** Authentication fails or you see errors about invalid private key format.

**Fix:** Environment variables often store newlines as literal `\n` strings. Replace them at runtime:

```ts
privateKey: process.env.FIREBASE_PRIVATE_KEY!.replace(/\\n/g, "\n")
```

See also the [AI Assistant Skill](#ai-assistant-skill) — agents use it to avoid this mistake during setup.

### Error: Requests hang on local dev

**Symptom:** Firebase Admin SDK requests hang or time out during local development.

**Fix:** Use the Firestore Emulator and set `FIRESTORE_EMULATOR_HOST=localhost:8080` before running your app. See [Using the Firestore Emulator](#using-the-firestore-emulator) for setup instructions. The [AI Assistant Skill](#ai-assistant-skill) includes emulator commands for agents.

### Error: `9 FAILED_PRECONDITION: The query requires an index`

**Symptom:** Queries on verification tokens fail with a `FAILED_PRECONDITION` / "The query requires an index" error (often surfaced by Better Auth as `Failed to parse state`).

**Fix:** Upgrade to `better-auth-firestore` v1.1 or later. Older versions issued a `where` + `orderBy` query that required a composite index; the adapter now sorts filtered queries in memory, so no index is needed. After upgrading, the error disappears and any previously created composite index can be removed.

If you cannot upgrade immediately, create the index from the URL in the error message, or generate it with:
```ts
import { generateIndexSetupUrl } from "better-auth-firestore";
const url = generateIndexSetupUrl(process.env.FIREBASE_PROJECT_ID!);
console.log(url); // Open this URL to create the index
```

### Error: `updateMany is not a function`, every sign-in returns 429, or `9 FAILED_PRECONDITION` on `rateLimit`

**Symptom:** With `rateLimit.storage: "database"`, auth routes return 500 with `TypeError: updateMany is not a function`, every request is rate limited even when the counter never rises, or production fails with `9 FAILED_PRECONDITION: The query requires an index` on the `rateLimit` collection.

**Fix:** Upgrade to v1.3 or later. The adapter implements Better Auth's `incrementOne` natively: the limiter's guards are evaluated in memory inside a Firestore transaction, so no composite index is needed anymore. (v1.2.x routed the limiter through a transactional `updateMany` fallback that pushed two inequality filters to Firestore and therefore required the `rateLimit` composite indexes.)

Note that Firestore emulators do **not** enforce composite indexes, so index failures only reproduce against a real Firestore instance.

### Error: `10 ABORTED: Aborted due to cross-transaction contention` on rate-limited routes

**Symptom:** With `rateLimit.storage: "database"`, some requests fail after about 13 seconds with `10 ABORTED: Aborted due to cross-transaction contention` (the emulator says `Transaction lock timeout`) when many requests arrive at once for one rate-limit key.

**Cause:** Better Auth's database rate limiter keeps one document per key (the client's IP and the path) and updates it in a transaction on every request. Firestore runs the transactions on one document one at a time ([data contention](https://firebase.google.com/docs/firestore/transaction-data-contention)), so a burst on one key waits in line, and the requests that wait too long are aborted. They fail closed: no request gets past the limit, and the count stays right. Measured from a laptop against a production database, one key handled about 3–4 requests a second. A server near the database should handle more, since each transaction makes several round trips. This is a property of a single Firestore document, not something the adapter can lift.

**Fix:**

- Set `advanced.ipAddress.ipAddressHeaders` to the header your proxy puts the client's IP in. Without it, clients behind a proxy can all share one key, and one document.
- If traffic on one key comes in bursts, keep rate limits in `secondaryStorage` (Redis, Upstash) with `rateLimit.storage: "secondary-storage"`, or in memory with `"memory"` (per server instance).

### Error: `Adapter "firestore" must implement incrementOne for atomic guarded counter updates`

**Symptom:** After upgrading to Better Auth 1.7, rate-limited routes, organization invitations / team seats, device authorization, or two-factor verification throw this error.

**Fix:** Upgrade `better-auth-firestore` to v1.3 or later. Better Auth 1.7 made `incrementOne` a required adapter method and removed the fallback older adapter versions relied on. See [Upgrading to Better Auth 1.7](#upgrading-to-better-auth-17).

### Existing users can't sign in after upgrading to Better Auth 1.7

**Symptom:** Sign-up works, but accounts created before the upgrade fail to sign in (email/password reports invalid credentials; social sign-in reports the account as not linked, or links a duplicate account to the email-matched user).

**Fix:** Upgrade Better Auth to 1.7.3 or later, which looks accounts up by `(providerId, accountId)` again. To stay on 1.7.0–1.7.2, run `npx better-auth-firestore backfill-account-issuers --apply` once to stamp the `issuer` field those releases use to look accounts up (dry run first without `--apply`). The adapter logs the same command at startup while documents are missing it. See [Upgrading to Better Auth 1.7](#upgrading-to-better-auth-17).

**If only your social users are affected and the backfill says there's nothing to do,** you ran it on adapter v1.3.0, which stamped `local:oauth:google` rather than the real `https://accounts.google.com` (same for `apple`, `facebook`, `line`). The field is present but wrong, so neither the startup warning nor the old command flags it. Upgrade the adapter and re-run the backfill — it repairs those documents. See [Upgrading to Better Auth 1.7](#upgrading-to-better-auth-17).

## FAQ

### Is there a Firebase adapter for Better Auth?

Yes. Better Auth ships no Firestore adapter of its own; `better-auth-firestore` is the Firestore adapter listed on Better Auth's [Community Adapters](https://www.better-auth.com/docs/adapters/community-adapters) page. Install `better-auth-firestore`, `firebase-admin` and `better-auth`, and pass `firestoreAdapter({ firestore })` as `database` in `betterAuth()` (see the [Quick start](#quick-start)). To also sign users in with Firebase Authentication, add [`better-auth-firebase-auth`](https://github.com/yultyyev/better-auth-firebase-auth).

### Auth.js `@auth/firebase-adapter` or Better Auth with Firestore?

Both keep users, accounts, sessions and verification tokens in your own Firestore through the Firebase Admin SDK, under the same default collection names. Auth.js is now maintained by the Better Auth team, which [recommends Better Auth for new projects](https://www.better-auth.com/blog/authjs-joins-better-auth) and keeps addressing Auth.js security patches. Better Auth adds its plugins, such as organizations, two-factor authentication and passkeys. To move an existing Auth.js project, see [Migration from Auth.js/NextAuth](#migration-from-authjsnextauth).

### Can I use Better Auth with Firebase?

Yes. Better Auth needs a database for its users, sessions, accounts and verification tokens, and `better-auth-firestore` makes your Firebase project's Firestore that database. To sign users in through Firebase Authentication (phone OTP, Google, email/password), add [`better-auth-firebase-auth`](https://github.com/yultyyev/better-auth-firebase-auth) on top: the two are built to work together. See [Use with Firebase Authentication](#use-with-firebase-authentication) and the [Quick start](#quick-start).

### Do I need Postgres or another SQL database to use Better Auth with Firestore?

No. Every Better Auth model, including plugin models such as `rateLimit`, is stored as a Firestore collection, so Firestore is the only database. The adapter needs a server-side Node.js runtime for the Firebase Admin SDK; see [Which runtimes are supported?](#which-runtimes-are-supported).

### Can I migrate from Auth.js / NextAuth without changing existing Firestore data?

Yes. `better-auth-firestore` is designed as a drop-in replacement for the Auth.js Firebase adapter with matching collection names and field shapes by default, so most projects do not need a Firestore data migration. See [Migration from Auth.js/NextAuth](#migration-from-authjsnextauth) for the adapter-specific details. The [AI Assistant Skill](#ai-assistant-skill) includes a migration guide for Cursor, Claude Code, and other agents.

### What's the difference between `better-auth-firestore` and `better-auth-firebase-auth`?

`better-auth-firestore` is a database adapter for storing Better Auth users, sessions, accounts, and verification tokens in Firestore through the Firebase Admin SDK. `better-auth-firebase-auth` is for Firebase Authentication provider integration such as Email/Password, Google sign-in, client/server token generation, and password reset flows. Use the Firestore adapter for data storage and the Firebase Auth plugin when you need Firebase Authentication features. Both packages have [AI Assistant Skills](#ai-assistant-skill) on [skills.sh](https://skills.sh).

### Which runtimes are supported?

This package supports any server-side Node.js runtime: Next.js on Vercel (the default serverless runtime), Cloud Functions, Cloud Run, and standalone Node.js. The only restriction is the Edge Runtime — if you explicitly set `export const runtime = 'edge'` on a route, the Firebase Admin SDK will not load. Standard Vercel deployments are fully supported. See [Runtime compatibility](#runtime-compatibility) for the full matrix. Agents should follow the runtime table in the [AI Assistant Skill](#ai-assistant-skill).

### Do I need a Firestore composite index for verification tokens?

No. Better Auth's verification-token lookup filters by `identifier` and orders by `createdAt`, which historically required a composite index. As of v1.1 the adapter applies the filter server-side and sorts the (small, per-identifier) result set in memory, so no composite index is required. See [Firestore Index (Optional)](#3-firestore-index-optional) for the optional tooling that remains available.

### Does the adapter support Better Auth 1.7?

Yes, from v1.3. The same release also works with Better Auth 1.6 (both are tested in CI). 1.7.3 and later need no data migration; if you deploy 1.7.0–1.7.2 with existing users, run the account issuer backfill first — see [Upgrading to Better Auth 1.7](#upgrading-to-better-auth-17).

## AI Assistant Skill

The agent skill lives at [`skills/firestore-better-auth/SKILL.md`](./skills/firestore-better-auth/SKILL.md). It works with Cursor, Claude Code, Codex, Copilot, Windsurf, and [70+ other agents](https://skills.sh) via the [skills.sh](https://skills.sh) ecosystem.

The skill teaches AI assistants the correct setup, environment variable handling, and common gotchas. It also triggers when you ask about adding Better Auth to a Firebase app, using Firestore with Better Auth, pairing it with Firebase Authentication, migrating from Auth.js/NextAuth, or troubleshooting `FIREBASE_PRIVATE_KEY` issues.

```bash
npx skills add yultyyev/better-auth-firestore
```

For LLM crawlers and AI search, see also [`llms.txt`](./llms.txt) at the repo root — a curated index of documentation, the skill file, and key setup facts.

Skill page: [skills.sh/yultyyev/better-auth-firestore/firestore-better-auth](https://skills.sh/yultyyev/better-auth-firestore/firestore-better-auth).

---

## Related Links

- [Better Auth Documentation](https://www.better-auth.com/docs)
- [Better Auth Adapter Guide](https://www.better-auth.com/docs/guides/create-a-db-adapter)
- [llms.txt](./llms.txt) — Curated index for AI assistants and LLM crawlers
- [better-auth-firebase-auth](https://github.com/yultyyev/better-auth-firebase-auth) — Firebase Auth plugin (Phone OTP, Google, Email/Password)
- [Auth.js Firebase Adapter](https://authjs.dev/getting-started/adapters/firebase) (legacy, for reference)
- [Auth.js joins Better Auth](https://www.better-auth.com/blog/authjs-joins-better-auth) - Announcement

## Build

```bash
pnpm build
```

## Reporting issues

Found a bug? First make sure you're on the latest version, then [open an issue](https://github.com/yultyyev/better-auth-firestore/issues) with the package version and a minimal repro. Please redact secrets and PII (Firebase project IDs, `FIREBASE_PRIVATE_KEY`, tokens, and `create_composite` index URLs).

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](./CONTRIBUTING.md) for development setup and code style.

## License

MIT.
