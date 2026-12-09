# Migrating from Auth.js (`@auth/firebase-adapter`)

Better Auth can keep using the Firestore data that Auth.js's Firebase adapter wrote, where it is: no export, no copy, no script. The collection names already match. Some field names don't, and a field mapping in your Better Auth config covers those.

This page covers only the database part. For route handlers, the client and server-side sessions, follow Better Auth's [NextAuth migration guide](https://www.better-auth.com/docs/guides/next-auth-migration-guide).

## How the two compare

| | `better-auth-firestore` | `@auth/firebase-adapter` (Auth.js) |
|---|---|---|
| **Framework** | Better Auth | Auth.js (NextAuth) |
| **Status** | Active; CI tests Better Auth 1.6 and 1.7 | Maintained by the Better Auth team, which recommends Better Auth for new projects ([announcement](https://www.better-auth.com/blog/authjs-joins-better-auth)) |
| **Storage** | Firestore through the Firebase Admin SDK | Firestore through the Firebase Admin SDK |
| **Default collections** | `users`, `sessions`, `accounts`, `verificationTokens` | `users`, `sessions`, `accounts`, `verificationTokens` |

## 1. Swap the adapter

```ts
// Before (Auth.js)
import { FirestoreAdapter } from "@auth/firebase-adapter";

// After (Better Auth)
import { betterAuth } from "better-auth";
import { firestoreAdapter } from "better-auth-firestore";
```

If you gave Auth.js custom collection names, pass the same names in `collections`, for example `firestoreAdapter({ firestore, collections: { accounts: "authjs_accounts" } })`.

## 2. Map Auth.js's field names

Better Auth looks up an account by `providerId` and `accountId`, and a session by `token`. Auth.js stored them as `provider`, `providerAccountId` and `sessionToken`. Without the mapping, Better Auth finds no account for a returning user.

```ts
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

Better Auth then reads the existing documents and writes new ones under the same names, so each collection keeps one shape. [`tests/authjs-migration.test.ts`](../tests/authjs-migration.test.ts) checks this against the Firestore emulator with documents in the shape Auth.js writes.

## 3. What doesn't carry over

- **Sessions.** Better Auth signs its own session cookie, so Auth.js session cookies don't work: every user signs in once after the switch. With the mapping, the old session documents still show in a user's session list (`listSessions`) until they expire, so delete them when you switch.
- **Pending email sign-in links.** Auth.js keeps them in `verificationTokens` as `identifier`, `token` and `expires`; Better Auth's verification documents use `identifier`, `value` and `expiresAt`. A link sent before the switch stops working, so the user requests a new one.
- **`emailVerified`.** Auth.js stored a date or `null`. Better Auth treats a date as verified and `null` as not verified, and it writes `true` or `false` when it changes the field.
- **`createdAt` and `updatedAt`.** Auth.js didn't store them, so older users have neither until Better Auth updates their document. A list sorted by `createdAt` puts those users first.
- **Token expiry.** Auth.js's `expires_at` (seconds) isn't mapped: Better Auth keeps its own `accessTokenExpiresAt` date, set the next time the user signs in with that provider.
