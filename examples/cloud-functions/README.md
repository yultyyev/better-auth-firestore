# Better Auth on Firebase Cloud Functions

[Better Auth](https://www.better-auth.com/) on Express, running as a 2nd-gen Cloud Function (`onRequest`) and storing users, sessions and accounts in Firestore through [`better-auth-firestore`](https://github.com/yultyyev/better-auth-firestore). Firebase Hosting serves the pages and rewrites `/api/**` to the function, so the site and the API share one origin.

- Sign-in is Better Auth email/password. For Firebase Authentication (phone OTP, Google, email/password), add [`better-auth-firebase-auth`](https://github.com/yultyyev/better-auth-firebase-auth).
- No service-account key: Cloud Functions gives the Admin SDK default credentials for its project.
- The session cookie is named `__session`, the only cookie Firebase Hosting passes to a function. See [Cookies behind Firebase Hosting](#cookies-behind-firebase-hosting).

## Files

| File | What it does |
|---|---|
| `src/auth.ts` | Better Auth config: Firestore adapter, email/password, bearer plugin, the `__session` cookie, the client IP behind Hosting |
| `src/index.ts` | The `api` function: Express with Better Auth at `/api/auth/*` and a session-guarded `/protected` page |
| `public/` | Static pages served by Hosting (`/login` signs up and in) |
| `firebase.json` | Functions source, Hosting rewrites, emulator ports |
| `.env.example` | `BETTER_AUTH_URL` and `BETTER_AUTH_TRUSTED_ORIGINS` |

## Run it on the emulators

Needs Node.js 24 and Java 21 or newer (the Firestore emulator). `.firebaserc` points at `demo-better-auth`, a demo project that exists only in the emulators, so no Firebase account is needed.

```bash
pnpm install
echo "BETTER_AUTH_URL=http://127.0.0.1:5002" > .env.local
echo "BETTER_AUTH_SECRET=$(openssl rand -base64 32)" > .secret.local
pnpm build
pnpm start
```

Open http://127.0.0.1:5002/login, sign up, and you land on `/protected`. The users, sessions and accounts appear in the Emulator UI at http://127.0.0.1:4000/firestore.

## Deploy

Cloud Functions needs the Blaze plan, and the project needs a Firestore database. The Firebase CLI is a dev dependency here, so run it through `pnpm exec`.

```bash
pnpm exec firebase login
pnpm exec firebase use --add                       # pick your project
cp .env.example .env                               # set BETTER_AUTH_URL=https://<project-id>.web.app
pnpm exec firebase functions:secrets:set BETTER_AUTH_SECRET
pnpm run deploy
```

The function runs as the project's default compute service account, which Google Cloud makes a project Editor. If your organization turns that automatic grant off, give the account `roles/datastore.user` so it can read and write Firestore.

`@google-cloud/functions-framework` is a dependency even though the code never imports it: Cloud Build refuses a pnpm project without it. `packageManager` pins pnpm 10 for the same reason. Without it Cloud Build installs the newest pnpm, and pnpm 11 ignores the `pnpm.overrides` in `package.json` and rejects lockfile entries published less than a day ago, so the build fails.

The function reads `BETTER_AUTH_SECRET` as a [Cloud Functions secret](https://firebase.google.com/docs/functions/config-env#secret-manager). Secrets only exist at runtime, which is why `src/index.ts` builds the Better Auth instance in `onInit` instead of at the top level: the Firebase CLI loads the module without them to find the functions it deploys.

**Rate limiting can't see the client IP behind Hosting.** Through the rewrite, `X-Forwarded-For` holds the client and a Google proxy, whose address changes from request to request across several Google ranges. Better Auth 1.7.29 ignores a header with more than one address unless [`advanced.ipAddress.trustedProxies`](https://www.better-auth.com/docs/concepts/rate-limit#connecting-ip-address) lists the proxies, so it logs `Rate limiting could not determine a client IP`, stores an empty `ipAddress` on sessions, and counts every visitor in one bucket per path. Past three sign-ins or sign-ups in ten seconds on one instance, everyone gets `429`. The function's own URL doesn't have this problem: there `X-Forwarded-For` is just the client.

Hosting also sends `Fastly-Client-IP`, which it always sets to the real client address, replacing any value the client sent. So `src/auth.ts` sets `advanced.ipAddress.ipAddressHeaders: ["fastly-client-ip", "x-forwarded-for"]`, which gives per-visitor limits through Hosting and falls back to `X-Forwarded-For` on the function URL. The catch is the function URL: it is public, and it passes `Fastly-Client-IP` through as sent, so someone calling it directly can pick any address and get around the limit. Without the setting, one person sending three bad sign-ins every ten seconds would lock everyone else out.

Better Auth's collections hold session tokens. The Admin SDK bypasses Firestore security rules, so keep the rules closed to client SDKs: see [Minimal Firestore Security Rules](https://github.com/yultyyev/better-auth-firestore#minimal-firestore-security-rules-serveradmin-only).

## Cookies behind Firebase Hosting

When Hosting rewrites a request to a function, it strips every cookie except one named `__session` ([Firebase docs: Using cookies](https://firebase.google.com/docs/hosting/manage-cache#using_cookies)). Better Auth names its session cookie `better-auth.session_token`, so with the defaults sign-up looks fine (the browser stores the cookie) and every request after it is signed out.

`src/auth.ts` fixes that in two settings:

```ts
advanced: {
  useSecureCookies: false,
  cookies: {
    session_token: {
      name: "__session",
      attributes: { secure: baseURL?.startsWith("https://") ?? true },
    },
  },
},
```

- **`name: "__session"`** is the cookie Hosting passes through. It is also part of Hosting's CDN cache key, so one user never gets another user's cached response.
- **`useSecureCookies: false`** stops Better Auth from adding the `__Secure-` prefix it puts on every cookie name when `baseURL` is https. `__Secure-__session` is not `__session`, and Hosting drops it. The `secure` attribute keeps the cookie https-only.

Only that one cookie reaches the function, so Better Auth features that set a second cookie don't work behind the rewrite:

- **Social sign-in (OAuth)** sets a `state` cookie and checks it on the callback, so behind the rewrite the callback fails with a state mismatch. Serve the app from the [function URL](#calling-the-function-url-directly) instead, or sign in with Firebase Authentication through [`better-auth-firebase-auth`](https://github.com/yultyyev/better-auth-firebase-auth), which posts an ID token instead of redirecting.
- **`session.cookieCache`** never sees its `session_data` cookie, so every session read goes to Firestore. Leave it off.
- **`rememberMe: false`** relies on a `dont_remember` cookie the function never receives.

**The Hosting emulator doesn't strip cookies.** On a deployed copy, a request carrying `a=1; better-auth.session_token=x; __session=2` reached the function as `__session=2` through Hosting, and with all three cookies through the function URL. firebase-tools 15.37's Hosting emulator forwards all three, so the default cookie name works on the emulators and fails after deploy. The repository's integration test sends back only `__session`, the way production Hosting does, so a wrong name fails in CI.

### Calling the function URL directly

Without Hosting, the function's own URL (the `https://api-….a.run.app` address `firebase deploy` prints) gets every cookie, so any cookie name works. Set `BETTER_AUTH_URL` to that URL. The `__session` settings are harmless there.

On the emulators, the function answers at `http://127.0.0.1:5001/demo-better-auth/us-central1/api/...`. The emulator removes the `/demo-better-auth/us-central1/api` prefix before Express sees the path, so `/api/auth/*` still matches.

### A frontend on another origin

Better Auth's session cookie is `SameSite=Lax`, so a browser doesn't send it on `fetch` calls from a page on another site. Two ways out:

- **Same site.** Serve the frontend from the same Hosting site, as `public/` does here, or from a subdomain of the same domain with Better Auth's [`crossSubDomainCookies`](https://www.better-auth.com/docs/concepts/cookies#cross-subdomain-cookies) and `credentials: true` in the CORS options. The cookie stays first-party.
- **Bearer tokens.** The example includes Better Auth's [bearer plugin](https://www.better-auth.com/docs/plugins/bearer). Add the frontend's origin to `BETTER_AUTH_TRUSTED_ORIGINS`: Better Auth trusts it, and the function's CORS middleware allows it and exposes the `set-auth-token` header. The frontend keeps the token from sign-in and sends it as `Authorization: Bearer <token>`:

```ts
import { createAuthClient } from "better-auth/client";

export const authClient = createAuthClient({
  baseURL: "https://your-project-id.web.app",
  fetchOptions: {
    // The token replaces the cookie, and the function's CORS allows no credentials.
    credentials: "omit",
    onSuccess: (ctx) => {
      const token = ctx.response.headers.get("set-auth-token");
      if (token) localStorage.setItem("bearer_token", token);
    },
    auth: {
      type: "Bearer",
      token: () => localStorage.getItem("bearer_token") ?? "",
    },
  },
});
```

A token in `localStorage` is readable by any script on the page, so this trades cookie protections for reach. Prefer the same-site setup when you control the domain.

## Integration test

CI runs this example on every pull request. From the repository root (Docker required; Java isn't, the Firestore emulator runs in a container):

```bash
pnpm build && pnpm test:example cloud-functions
```

The test installs the repository's packed build (not the npm release) into a copy of this folder and starts a Firestore emulator. It moves Hosting to the test port, then runs `pnpm build` and `pnpm start` (the Functions and Hosting emulators) and checks over HTTP, through the Hosting rewrite and sending back only `__session`:

- sign-up sets `__session`;
- `get-session` returns the user;
- the user, session and account documents exist;
- `/protected` loads when signed in and redirects when signed out;
- sign-out deletes the session;
- email/password sign-in starts a new one;
- a frontend on another origin passes the CORS preflight, signs in, reads `set-auth-token`, and that token alone authenticates `get-session`.

The steps are in `scripts/test-example.sh` and `scripts/test-example.mjs`.
