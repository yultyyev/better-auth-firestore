// Assertions for scripts/test-example.sh: signs a user up, in and out of a
// running example over HTTP and checks what the adapter stored in the
// Firestore emulator. Reads BETTER_AUTH_URL, FIRESTORE_EMULATOR_HOST,
// FIREBASE_PROJECT_ID and EXAMPLE_SESSION_COOKIE from the environment the
// shell script exports.
import assert from "node:assert/strict";
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

const base = process.env.BETTER_AUTH_URL;
assert.ok(base, "BETTER_AUTH_URL is not set");
assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "FIRESTORE_EMULATOR_HOST is not set");

// The adapter's default collection names.
const db = getFirestore(initializeApp({ projectId: process.env.FIREBASE_PROJECT_ID }, "example-test"));

// Set for an example served through Firebase Hosting, which forwards only the
// cookie named `__session` to the function behind a rewrite
// (https://firebase.google.com/docs/hosting/manage-cache#using_cookies). The
// Hosting emulator forwards every cookie, so the test drops the others itself.
const onlyCookie = process.env.EXAMPLE_SESSION_COOKIE;

const email = `example-${Date.now()}@example.test`;
const password = "example-password-123";

/** Better Auth rejects cross-origin POSTs, so send the app's own origin. */
function post(path, body, cookie) {
	return fetch(new URL(path, base), {
		method: "POST",
		headers: {
			"content-type": "application/json",
			origin: base,
			...(cookie ? { cookie } : {}),
		},
		body: JSON.stringify(body ?? {}),
		redirect: "manual",
	});
}

function get(path, cookie) {
	return fetch(new URL(path, base), {
		headers: cookie ? { cookie } : {},
		redirect: "manual",
	});
}

/** Echo the cookies the response set, as the browser would send them back. */
function cookieHeader(response) {
	return response.headers
		.getSetCookie()
		.map((c) => c.split(";")[0])
		.filter((c) => !onlyCookie || c.startsWith(`${onlyCookie}=`))
		.join("; ");
}

/** The session cookie: `__session` behind Hosting, Better Auth's default name otherwise. */
function assertSessionCookie(cookie, what) {
	if (onlyCookie) assert.ok(cookie.startsWith(`${onlyCookie}=`), `${what} set no ${onlyCookie} cookie`);
	else assert.ok(cookie.includes("session_token"), `${what} set no session cookie: ${cookie}`);
}

async function step(name, fn) {
	await fn();
	console.log(`    ok  ${name}`);
}

let cookie = "";
let userId = "";
let bearerToken = "";

await step("sign-up returns Set-Cookie", async () => {
	const res = await post("/api/auth/sign-up/email", { email, password, name: "Example Test" });
	const text = await res.text();
	assert.equal(res.status, 200, `sign-up: HTTP ${res.status} ${text}`);
	cookie = cookieHeader(res);
	assertSessionCookie(cookie, "sign-up");
	userId = JSON.parse(text).user?.id;
	assert.ok(userId, "sign-up returned no user id");
});

await step("get-session returns the user", async () => {
	const res = await get("/api/auth/get-session", cookie);
	assert.equal(res.status, 200);
	const body = await res.json();
	assert.equal(body?.user?.email, email);
	assert.equal(body?.user?.id, userId);
});

await step("user, session and account documents exist in Firestore", async () => {
	const user = await db.collection("users").doc(userId).get();
	assert.ok(user.exists, `no users/${userId}`);
	assert.equal(user.get("email"), email);
	const sessions = await db.collection("sessions").where("userId", "==", userId).get();
	assert.equal(sessions.size, 1, `expected 1 session, found ${sessions.size}`);
	const accounts = await db.collection("accounts").where("userId", "==", userId).get();
	assert.equal(accounts.size, 1, `expected 1 account, found ${accounts.size}`);
	assert.equal(accounts.docs[0].get("providerId"), "credential");
});

await step("/protected loads when signed in", async () => {
	const res = await get("/protected", cookie);
	assert.equal(res.status, 200, `/protected signed in: HTTP ${res.status}`);
	assert.ok((await res.text()).includes(email), "/protected does not show the user's email");
});

await step("/protected redirects when signed out", async () => {
	const res = await get("/protected");
	assert.ok([302, 303, 307, 308].includes(res.status), `/protected signed out: HTTP ${res.status}`);
	assert.match(res.headers.get("location") ?? "", /\/login/);
});

await step("sign-out clears the session", async () => {
	const res = await post("/api/auth/sign-out", {}, cookie);
	const text = await res.text();
	assert.equal(res.status, 200, `sign-out: HTTP ${res.status} ${text}`);
	const session = await (await get("/api/auth/get-session", cookie)).json();
	assert.equal(session, null, "get-session still returns a session after sign-out");
	const sessions = await db.collection("sessions").where("userId", "==", userId).get();
	assert.equal(sessions.size, 0, `sign-out left ${sessions.size} session document(s)`);
	const protectedRes = await get("/protected", cookie);
	assert.ok([302, 303, 307, 308].includes(protectedRes.status), "/protected still loads after sign-out");
});

await step("sign-in with email and password starts a new session", async () => {
	const res = await post("/api/auth/sign-in/email", { email, password });
	const text = await res.text();
	assert.equal(res.status, 200, `sign-in: HTTP ${res.status} ${text}`);
	cookie = cookieHeader(res);
	assertSessionCookie(cookie, "sign-in");
	bearerToken = res.headers.get("set-auth-token") ?? "";
	const session = await (await get("/api/auth/get-session", cookie)).json();
	assert.equal(session?.user?.id, userId);
	const sessions = await db.collection("sessions").where("userId", "==", userId).get();
	assert.equal(sessions.size, 1, `expected 1 session after sign-in, found ${sessions.size}`);
});

// Only for an example with Better Auth's bearer plugin, which answers sign-in
// with a `set-auth-token` header. A skip is logged, not silent.
if (bearerToken) {
	await step("a frontend on another origin signs in and uses the bearer token alone", async () => {
		const frontend = process.env.BETTER_AUTH_TRUSTED_ORIGINS?.split(",")[0];
		assert.ok(frontend, "BETTER_AUTH_TRUSTED_ORIGINS is not set");
		const signInURL = new URL("/api/auth/sign-in/email", base);
		const preflight = await fetch(signInURL, {
			method: "OPTIONS",
			headers: {
				origin: frontend,
				"access-control-request-method": "POST",
				"access-control-request-headers": "content-type",
			},
		});
		assert.ok(preflight.ok, `CORS preflight: HTTP ${preflight.status}`);
		assert.equal(preflight.headers.get("access-control-allow-origin"), frontend, "CORS preflight does not allow the frontend");
		// No cookie, as from a browser with credentials: "omit": the token is the session.
		const signIn = await fetch(signInURL, {
			method: "POST",
			headers: { "content-type": "application/json", origin: frontend },
			body: JSON.stringify({ email, password }),
		});
		const text = await signIn.text();
		assert.equal(signIn.status, 200, `cross-origin sign-in: HTTP ${signIn.status} ${text}`);
		assert.equal(signIn.headers.get("access-control-allow-origin"), frontend, "CORS does not allow the frontend");
		assert.match(signIn.headers.get("access-control-expose-headers") ?? "", /set-auth-token/i, "the frontend cannot read set-auth-token");
		const token = signIn.headers.get("set-auth-token");
		assert.ok(token, "cross-origin sign-in sent no set-auth-token");
		const session = await fetch(new URL("/api/auth/get-session", base), {
			headers: { authorization: `Bearer ${token}`, origin: frontend },
		});
		assert.equal((await session.json())?.user?.id, userId, "the bearer token did not authenticate");
	});
} else {
	console.log("    --  skipped: a frontend on another origin (sign-in sent no set-auth-token)");
}

console.log("==> example integration test passed");
process.exit(0);
