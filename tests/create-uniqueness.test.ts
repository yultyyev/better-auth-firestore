import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { betterAuth } from "better-auth";
import { emailOTP } from "better-auth/plugins";
import type { Firestore } from "firebase-admin/firestore";
import { firestoreAdapter } from "../src";
import { initFirestore } from "../src/firestore";

// better-auth's `create` is an INSERT: a row that already exists under the
// same id must make it fail, as it does in every SQL adapter and in MongoDB.
// Firestore's `set()` silently replaces the document instead, which turned
// every first-writer-wins reservation (`reserveVerificationValue` — SAML
// assertion and DPoP proof replay protection, the SIWE email claim, the 1.7
// unverified-account cleanup lock) into "everyone wins". Firestore also has
// no unique constraints, which the database-backed rate limiter relies on for
// `rateLimit.key`; the adapter restores that one by keying the model's
// documents by the key.

const COLLECTIONS = {
	users: "cu_users",
	sessions: "cu_sessions",
	accounts: "cu_accounts",
	verificationTokens: "cu_verifications",
};
// A dedicated collection so this file never races the other rate-limit suite.
const RATE_LIMIT_COLLECTION = "cu_rate_limit";

// better-auth 1.7.28+ recovers from a racing duplicate create only when its
// `isUniqueViolation` accepts the adapter's error. Older releases don't
// export it (and create no row with a deterministic id), so it is loaded
// through the installed better-auth, if it is there.
type UniqueViolationCheck = (error: unknown) => boolean;
async function loadIsUniqueViolation(): Promise<
	UniqueViolationCheck | undefined
> {
	try {
		const fromBetterAuth = createRequire(
			createRequire(import.meta.url).resolve("better-auth"),
		);
		const mod = await import(
			pathToFileURL(fromBetterAuth.resolve("@better-auth/core/db/internal"))
				.href
		);
		return typeof mod.isUniqueViolation === "function"
			? mod.isUniqueViolation
			: undefined;
	} catch {
		return undefined;
	}
}
const isUniqueViolation = await loadIsUniqueViolation();

// The shape `isUniqueViolation` reads: a "duplicate key" message, and neither
// a `code` (any code disables the message check) nor a `cause` (it returns
// the cause's verdict). Asserted on every Better Auth line; the real check
// runs where the installed release has it.
async function expectUniqueViolation(promise: Promise<unknown>) {
	const error = await promise.then(
		() => undefined,
		(reason: unknown) => reason,
	);
	expect(error).toBeInstanceOf(Error);
	expect((error as Error).message).toMatch(/^Duplicate key: /);
	expect(error).not.toHaveProperty("code");
	expect(error).not.toHaveProperty("cause");
	if (isUniqueViolation) expect(isUniqueViolation(error)).toBe(true);
}

async function clearAll(db: Firestore) {
	for (const name of [...Object.values(COLLECTIONS), RATE_LIMIT_COLLECTION]) {
		const snap = await db.collection(name).get();
		await Promise.all(snap.docs.map((d) => d.ref.delete()));
	}
}

describe("create is an insert, not an upsert", () => {
	const db = initFirestore({
		name: "test-create-uniqueness",
		projectId: "test",
	});
	const MAX_ATTEMPTS = 3;

	const auth = betterAuth({
		database: firestoreAdapter({ firestore: db, collections: COLLECTIONS }),
		emailAndPassword: { enabled: true },
		secret: "test-secret-not-for-prod",
		baseURL: "http://localhost",
		rateLimit: {
			enabled: true,
			storage: "database",
			modelName: RATE_LIMIT_COLLECTION,
			customRules: {
				"/sign-in/email": { max: MAX_ATTEMPTS, window: 60 },
			},
		},
	});

	const sentOtps: string[] = [];
	// Holds every OTP insert until all racing sends reach it. Each send deletes
	// the previous row first, so without the barrier a slow send could delete
	// a fast one's row and insert its own code without any duplicate.
	let insertBarrier:
		| {
				arrived: number;
				size: number;
				open: Promise<void>;
				release: () => void;
		  }
		| undefined;
	const otpAuth = betterAuth({
		database: firestoreAdapter({ firestore: db, collections: COLLECTIONS }),
		secret: "test-secret-not-for-prod",
		baseURL: "http://localhost",
		databaseHooks: {
			verification: {
				create: {
					before: async () => {
						if (!insertBarrier) return;
						if (++insertBarrier.arrived === insertBarrier.size)
							insertBarrier.release();
						await insertBarrier.open;
					},
				},
			},
		},
		plugins: [
			emailOTP({
				async sendVerificationOTP({ otp }) {
					sentOtps.push(otp);
				},
			}),
		],
	});

	const verificationRow = (value: string) => ({
		identifier: "fixed-identifier",
		value,
		expiresAt: new Date(Date.now() + 60_000),
		createdAt: new Date(),
		updatedAt: new Date(),
	});

	afterEach(async () => {
		await clearAll(db);
	});

	it("reserveVerificationValue is first-writer-wins", async () => {
		const ctx = await auth.$context;
		const reserve = (value: string) =>
			ctx.internalAdapter.reserveVerificationValue({
				identifier: "saml-used-assertion:_abc",
				value,
				expiresAt: new Date(Date.now() + 60_000),
			});

		expect(await reserve("first")).toBe(true);
		expect(await reserve("second")).toBe(false);

		const rows = await db
			.collection(COLLECTIONS.verificationTokens)
			.where("identifier", "==", "saml-used-assertion:_abc")
			.get();
		expect(rows.size).toBe(1);
		expect(rows.docs[0]?.data().value).toBe("first");
	});

	it("a second create with the same id fails and leaves the document untouched", async () => {
		const ctx = await auth.$context;
		await ctx.adapter.create({
			model: "verification",
			data: { id: "fixed-id", ...verificationRow("first") },
			forceAllowId: true,
		});
		await expectUniqueViolation(
			ctx.adapter.create({
				model: "verification",
				data: { id: "fixed-id", ...verificationRow("second") },
				forceAllowId: true,
			}),
		);

		const doc = await db
			.collection(COLLECTIONS.verificationTokens)
			.doc("fixed-id")
			.get();
		expect(doc.data()?.value).toBe("first");
	});

	it("the same holds for a create inside a transaction", async () => {
		const ctx = await auth.$context;
		await ctx.adapter.create({
			model: "verification",
			data: { id: "fixed-id", ...verificationRow("first") },
			forceAllowId: true,
		});
		await expectUniqueViolation(
			ctx.adapter.transaction(async (tx) => {
				await tx.create({
					model: "verification",
					data: { id: "fixed-id", ...verificationRow("second") },
					forceAllowId: true,
				});
			}),
		);

		const doc = await db
			.collection(COLLECTIONS.verificationTokens)
			.doc("fixed-id")
			.get();
		expect(doc.data()?.value).toBe("first");
	});

	it("a create staged over a delete of the same id in one transaction replaces the document", async () => {
		const ctx = await auth.$context;
		await ctx.adapter.create({
			model: "verification",
			data: { id: "fixed-id", ...verificationRow("first") },
			forceAllowId: true,
		});
		await ctx.adapter.transaction(async (tx) => {
			await tx.delete({
				model: "verification",
				where: [{ field: "id", value: "fixed-id" }],
			});
			await tx.create({
				model: "verification",
				data: { id: "fixed-id", ...verificationRow("second") },
				forceAllowId: true,
			});
		});

		const doc = await db
			.collection(COLLECTIONS.verificationTokens)
			.doc("fixed-id")
			.get();
		expect(doc.data()?.value).toBe("second");
	});

	// 1.7.28+ stores an OTP under an id derived from its identifier, so
	// concurrent sends for one email race on the same document. The losers
	// must get the winner's row back (and reuse its code), not an error: a
	// double-clicked "send code" used to fail with `6 ALREADY_EXISTS`.
	it.skipIf(!isUniqueViolation)(
		"concurrent OTP sends for one email all succeed with one stored code",
		async () => {
			sentOtps.length = 0;
			let release = () => {};
			const open = new Promise<void>((resolve) => {
				release = resolve;
			});
			insertBarrier = { arrived: 0, size: 3, open, release };
			const email = `otp-race-${Date.now()}@example.com`;
			const send = () =>
				otpAuth.api.sendVerificationOTP({
					body: { email, type: "sign-in" },
				});

			const results = await Promise.allSettled([send(), send(), send()]);
			insertBarrier = undefined;
			expect(results.map((r) => r.status)).toEqual([
				"fulfilled",
				"fulfilled",
				"fulfilled",
			]);

			const rows = await db
				.collection(COLLECTIONS.verificationTokens)
				.where("identifier", "==", `sign-in-otp-${email}`)
				.get();
			expect(rows.size).toBe(1);
			expect(sentOtps).toHaveLength(3);
			expect(new Set(sentOtps).size).toBe(1);
		},
	);

	// The limiter reads the row for a key, creates one when it is missing and
	// treats a duplicate-key failure as "another request created it — re-read
	// and increment". Without a unique `key`, a burst of concurrent first
	// requests created one row per request, each with its own budget: 12
	// requests against `max: 3` were all allowed, and the next 24 as well.
	it("database rate limiting keeps one row per key under a concurrent first burst", async () => {
		const email = `rl-${Date.now()}@example.com`;
		await auth.api.signUpEmail({
			body: { email, password: "password1234", name: "Rate Limited" },
		});
		const request = () =>
			new Request("http://localhost/api/auth/sign-in/email", {
				method: "POST",
				headers: {
					"content-type": "application/json",
					"x-forwarded-for": "203.0.113.77",
				},
				body: JSON.stringify({ email, password: "wrong-password" }),
			});

		const burst = await Promise.all(
			Array.from({ length: 12 }, () => auth.handler(request())),
		);
		let allowed = burst.filter((r) => r.status !== 429).length;
		for (let i = 0; i < 5; i++) {
			if ((await auth.handler(request())).status !== 429) allowed++;
		}

		const rows = await db.collection(RATE_LIMIT_COLLECTION).get();
		expect(rows.size).toBe(1);
		expect(allowed).toBeLessThanOrEqual(MAX_ATTEMPTS);
		expect(allowed).toBeGreaterThan(0);
	}, 30_000);
});
