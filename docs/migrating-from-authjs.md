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

If you gave Auth.js custom collection names, pass the same names in `collections`, for example `firestoreAdapter({ firestore, collections: { accounts: "authjs_accounts" } })`. If Auth.js used `namingStrategy: "snake_case"`, pass `namingStrategy: "snake_case"` too: the adapter then reads `provider_account_id`, `user_id`, `session_token`, `email_verified` and the `verification_tokens` collection, as Auth.js wrote them.

Use Better Auth 1.6 or 1.7.3 and later. 1.7.0–1.7.2 look accounts up by an `issuer` field that Auth.js documents don't have.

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

Better Auth then reads the existing documents and writes new ones under the same names, so each collection keeps one shape. [`tests/authjs-migration.test.ts`](../tests/authjs-migration.test.ts) checks the mapping, snake_case and the cleanup below against the Firestore emulator, with documents in the shape Auth.js writes.

The mapping renames fields, not the values in them. Better Auth finds an account only if `provider` and `providerAccountId` hold what its own provider returns, and that isn't true of every provider. For Microsoft Entra ID, for example, Auth.js stored `microsoft-entra-id` and the token's `sub`, while Better Auth's `microsoft` provider uses the `oid` claim. Check each provider you use: where they differ, users can't reach their existing account through that provider until both values are rewritten or the account is linked again.

## 3. Make `emailVerified` a boolean

Auth.js stored a date in `emailVerified` for a user who signed in by email, and `null` for one who signed up with an OAuth provider. Better Auth expects `true` or `false`: changing a user's email, for example, checks for `true`, so a date counts as unverified. Run this once, after Auth.js stops serving requests and before Better Auth starts, with the Firestore instance and collection names you pass to the adapter (with snake_case, the field is `email_verified`):

```ts
const users = await firestore.collection("users").get();
const writer = firestore.bulkWriter();
const updates = users.docs
  .filter((user) => typeof user.get("emailVerified") !== "boolean")
  .map((user) =>
    writer.update(user.ref, { emailVerified: user.get("emailVerified") != null }),
  );
await writer.close();
await Promise.all(updates); // rejects if any update failed
```

A user who signed up with OAuth gets `false`. Better Auth sets it to `true` the next time that user signs in with a provider that reports the same email as verified. Until then, Better Auth's magic-link and email-OTP sign-in delete all of the user's OAuth account links the first time they sign in by email, its protection against accounts registered with someone else's address.

## 4. What doesn't carry over

- **Sessions.** Better Auth signs its own session cookie, so Auth.js session cookies don't work: every user signs in once after the switch. With the mapping, the old session documents still show in a user's session list (`listSessions`) until they expire, so delete them when you switch.
- **Pending email sign-in links.** Auth.js keeps them in `verificationTokens` as `identifier`, `token` and `expires`; Better Auth's verification documents use `identifier`, `value` and `expiresAt`. A link sent before the switch stops working, so the user requests a new one.
- **`createdAt` and `updatedAt`.** Auth.js didn't store them, so older users have neither until Better Auth updates their document. A list sorted by `createdAt` puts those users first.
- **Token expiry.** Auth.js's `expires_at` (seconds) isn't mapped, so until a user signs in with that provider again, Better Auth's `getAccessToken` can't tell the stored access token has expired and doesn't refresh it. If your app calls provider APIs with stored tokens, set `accessTokenExpiresAt` to `new Date(expires_at * 1000)` on those accounts, or have users sign in with the provider again.
- **Scopes.** Auth.js stored `scope` as the provider returned it, usually separated by spaces. Better Auth separates scopes with commas, so `listAccounts` and `getAccessToken` report a space-separated `scope` as one scope. If your app reads them, replace the spaces with commas.
