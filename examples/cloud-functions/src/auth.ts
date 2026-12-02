import { betterAuth } from "better-auth";
import { bearer } from "better-auth/plugins";
import { firestoreAdapter } from "better-auth-firestore";
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

/**
 * Builds the Better Auth instance. Call it from `onInit` (see index.ts), not at
 * the top level: the Firebase CLI loads this module without secrets to find
 * the functions it deploys, and BETTER_AUTH_SECRET only exists at runtime.
 */
export function createAuth() {
	const baseURL = process.env.BETTER_AUTH_URL;
	return betterAuth({
		baseURL,
		// BETTER_AUTH_SECRET and BETTER_AUTH_TRUSTED_ORIGINS are read from the
		// environment by Better Auth itself.
		//
		// No credentials here: Cloud Functions gives the Admin SDK default
		// credentials for the project, and the emulator points it at
		// FIRESTORE_EMULATOR_HOST.
		database: firestoreAdapter({ firestore: getFirestore(initializeApp()) }),
		emailAndPassword: { enabled: true },
		// A frontend on another origin sends `Authorization: Bearer <token>`
		// instead of a cookie. See the README.
		plugins: [bearer()],
		advanced: {
			// Firebase Hosting forwards only a cookie named exactly `__session` to
			// the function behind a rewrite, so the session cookie gets that name.
			// Better Auth would prefix it with `__Secure-` on an https baseURL,
			// which Hosting would drop: turn the prefix off and set `secure` on
			// the cookie itself.
			useSecureCookies: false,
			cookies: {
				session_token: {
					name: "__session",
					attributes: { secure: baseURL?.startsWith("https://") ?? true },
				},
			},
			// Behind Hosting, X-Forwarded-For lists the client and a Google proxy
			// whose address keeps changing, so Better Auth can't take the client IP
			// from it and would rate-limit every visitor as one. Hosting sets
			// Fastly-Client-IP to the real client instead. The function's own URL
			// passes that header through as sent, so a caller there can fake it.
			ipAddress: { ipAddressHeaders: ["fastly-client-ip", "x-forwarded-for"] },
		},
	});
}

export type Auth = ReturnType<typeof createAuth>;
