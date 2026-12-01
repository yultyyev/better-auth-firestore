// Assertions for scripts/test-example.sh: signs a user up, in and out of a
// running example over HTTP and checks what the adapter stored in the
// Firestore emulator. Reads BETTER_AUTH_URL, FIRESTORE_EMULATOR_HOST and
// FIREBASE_PROJECT_ID from the environment the shell script exports.
import assert from "node:assert/strict";
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

const base = process.env.BETTER_AUTH_URL;
assert.ok(base, "BETTER_AUTH_URL is not set");
assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "FIRESTORE_EMULATOR_HOST is not set");

// The adapter's default collection names.
const db = getFirestore(initializeApp({ projectId: process.env.FIREBASE_PROJECT_ID }, "example-test"));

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

/** Echo every cookie the response set, whatever Better Auth names it. */
function cookieHeader(response) {
	return response.headers
		.getSetCookie()
		.map((c) => c.split(";")[0])
		.join("; ");
}

async function step(name, fn) {
	await fn();
	console.log(`    ok  ${name}`);
}

let cookie = "";
let userId = "";

await step("sign-up returns Set-Cookie", async () => {
	const res = await post("/api/auth/sign-up/email", { email, password, name: "Example Test" });
	const text = await res.text();
	assert.equal(res.status, 200, `sign-up: HTTP ${res.status} ${text}`);
	cookie = cookieHeader(res);
	assert.ok(cookie.includes("session_token"), `sign-up set no session cookie: ${cookie}`);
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
	assert.ok(cookie.includes("session_token"), `sign-in set no session cookie: ${cookie}`);
	const session = await (await get("/api/auth/get-session", cookie)).json();
	assert.equal(session?.user?.id, userId);
	const sessions = await db.collection("sessions").where("userId", "==", userId).get();
	assert.equal(sessions.size, 1, `expected 1 session after sign-in, found ${sessions.size}`);
});

console.log("==> example integration test passed");
process.exit(0);
