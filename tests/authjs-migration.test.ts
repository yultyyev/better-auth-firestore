import { betterAuth } from "better-auth";
import type { Firestore } from "firebase-admin/firestore";
import { firestoreAdapter } from "../src";
import { initFirestore } from "../src/firestore";

// docs/migrating-from-authjs.md: @auth/firebase-adapter uses the same default
// collection names, but other field names than Better Auth's. Better Auth
// reads its documents only through the field mapping that guide gives.

const COLLECTIONS = {
	users: "am_users",
	sessions: "am_sessions",
	accounts: "am_accounts",
	verificationTokens: "am_verifications",
};

// The mapping from docs/migrating-from-authjs.md.
const AUTHJS_FIELDS = {
	account: {
		fields: {
			accountId: "providerAccountId",
			providerId: "provider",
			accessToken: "access_token",
			refreshToken: "refresh_token",
			idToken: "id_token",
		},
	},
	session: { fields: { token: "sessionToken", expiresAt: "expires" } },
};

const db = initFirestore({ name: "test-authjs-migration", projectId: "test" });

async function clearAll(firestore: Firestore) {
	for (const name of Object.values(COLLECTIONS)) {
		const snap = await firestore.collection(name).get();
		await Promise.all(snap.docs.map((d) => d.ref.delete()));
	}
}

// What @auth/firebase-adapter writes (packages/adapter-firebase/src/index.ts).
async function seedAuthjsDocuments() {
	await db
		.collection(COLLECTIONS.users)
		.doc("u1")
		.set({
			name: "Ada",
			email: "ada@example.com",
			emailVerified: new Date("2025-01-01T00:00:00Z"),
			image: null,
		});
	await db.collection(COLLECTIONS.accounts).doc("a1").set({
		userId: "u1",
		type: "oauth",
		provider: "google",
		providerAccountId: "g-123",
		access_token: "at-1",
		token_type: "bearer",
		scope: "openid email",
	});
}

function authWith(mapping: Partial<typeof AUTHJS_FIELDS>) {
	return betterAuth({
		database: firestoreAdapter({ firestore: db, collections: COLLECTIONS }),
		secret: "test-secret-not-for-prod",
		baseURL: "http://localhost",
		socialProviders: { google: { clientId: "id", clientSecret: "secret" } },
		...mapping,
	});
}

async function findGoogleAccount(auth: ReturnType<typeof authWith>) {
	const { adapter } = await auth.$context;
	return adapter.findOne<{ userId: string; accessToken?: string }>({
		model: "account",
		where: [
			{ field: "providerId", value: "google" },
			{ field: "accountId", value: "g-123" },
		],
	});
}

describe("Auth.js Firebase adapter documents", () => {
	beforeEach(async () => {
		await clearAll(db);
		await seedAuthjsDocuments();
	});
	afterAll(async () => {
		await clearAll(db);
	});

	it("are not found by Better Auth's field names", async () => {
		expect(await findGoogleAccount(authWith({}))).toBeNull();
	});

	it("are found with the documented field mapping", async () => {
		const auth = authWith(AUTHJS_FIELDS);
		const account = await findGoogleAccount(auth);
		expect(account).toMatchObject({ userId: "u1", accessToken: "at-1" });

		const { internalAdapter } = await auth.$context;
		const found = await internalAdapter.findUserByEmail("ada@example.com", {
			includeAccounts: true,
		});
		expect(found?.user.id).toBe("u1");
		expect(found?.user.emailVerified).toBeTruthy();
		expect(found?.accounts.map((a) => a.providerId)).toEqual(["google"]);
	});

	it("keep one shape: new sessions are written under Auth.js's names", async () => {
		const auth = authWith(AUTHJS_FIELDS);
		const { internalAdapter } = await auth.$context;
		const session = await internalAdapter.createSession("u1");
		expect((await internalAdapter.findSession(session.token))?.user.id).toBe(
			"u1",
		);

		const stored = (
			await db.collection(COLLECTIONS.sessions).doc(session.id).get()
		).data();
		expect(stored).toMatchObject({ sessionToken: session.token, userId: "u1" });
		expect(stored).toHaveProperty("expires");
		expect(stored).not.toHaveProperty("token");
	});
});
