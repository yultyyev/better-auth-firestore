import { betterAuth } from "better-auth";
import { organization } from "better-auth/plugins";
import type { Firestore } from "firebase-admin/firestore";
import { firestoreAdapter } from "../src";
import { initFirestore } from "../src/firestore";

// Firestore document ids have constraints
// (https://firebase.google.com/docs/firestore/quotas#collections_documents_and_fields):
// no `/`, not `.` or `..`, not `__.*__`, valid UTF-8, at most 1,500 bytes.
// better-auth passes ids that callers send straight to the adapter: an
// invitation id in a request body, an organization id in a query string.
// No document can have an id that breaks those rules, so a lookup by one
// matches nothing, as it would in SQL, and creating one fails with a clear
// error.

const COLLECTIONS = {
	users: "di_users",
	sessions: "di_sessions",
	accounts: "di_accounts",
	verificationTokens: "di_verifications",
};

const INVALID_IDS: [string, string][] = [
	["a slash", "a/b"],
	["an empty segment", "a//b"],
	["a trailing slash", "a/"],
	["a nested document path", "u1/orders/o1"],
	["`.`", "."],
	["`..`", ".."],
	["a reserved `__.*__` name", "__id__"],
	["a lone surrogate", "a\uD800b"],
	["more than 1,500 bytes", "é".repeat(751)],
];

describe("ids that cannot be Firestore document ids", () => {
	const db: Firestore = initFirestore({
		name: "test-doc-ids",
		projectId: "test-doc-ids",
	});

	const auth = betterAuth({
		database: firestoreAdapter({ firestore: db, collections: COLLECTIONS }),
		emailAndPassword: { enabled: true },
		plugins: [organization()],
		secret: "test-secret-not-for-prod",
		baseURL: "http://localhost",
	});

	const userData = (email: string) => ({
		email,
		name: email,
		emailVerified: false,
		createdAt: new Date(),
		updatedAt: new Date(),
	});

	// A document under the users collection that is not a user: what a lookup
	// by `u1/orders/o1` would reach if the id went into a document path as is.
	const nested = () =>
		db.collection(COLLECTIONS.users).doc("u1").collection("orders").doc("o1");

	beforeEach(async () => {
		await nested().set(userData("nested@example.com"));
	});

	afterEach(async () => {
		for (const name of [
			...Object.values(COLLECTIONS),
			"organization",
			"member",
			"invitation",
		]) {
			await db.recursiveDelete(db.collection(name));
		}
	});

	const byId = (id: string) => [{ field: "id", value: id }];

	describe.each(INVALID_IDS)("an id with %s", (_label, id) => {
		it("matches nothing in every read and write", async () => {
			const { adapter } = await auth.$context;
			const kept = await adapter.create<{ id: string }>({
				model: "user",
				data: userData("kept@example.com"),
			});

			await expect(
				adapter.findOne({ model: "user", where: byId(id) }),
			).resolves.toBeNull();
			await expect(
				adapter.findMany({
					model: "user",
					where: [{ field: "id", operator: "in", value: [kept.id, id] }],
				}),
			).resolves.toEqual([expect.objectContaining({ id: kept.id })]);
			await expect(
				adapter.count({ model: "user", where: byId(id) }),
			).resolves.toBe(0);
			await expect(
				adapter.update({
					model: "user",
					where: byId(id),
					update: { name: "changed" },
				}),
			).resolves.toBeNull();
			await expect(
				adapter.updateMany({
					model: "user",
					where: byId(id),
					update: { name: "changed" },
				}),
			).resolves.toBe(0);
			await expect(
				adapter.delete({ model: "user", where: byId(id) }),
			).resolves.toBeUndefined();
			await expect(
				adapter.deleteMany({ model: "user", where: byId(id) }),
			).resolves.toBe(0);
			// Required in 1.7; 1.6's adapter has neither.
			const native = adapter as unknown as {
				incrementOne?: (args: object) => Promise<unknown>;
				consumeOne?: (args: object) => Promise<unknown>;
			};
			if (native.incrementOne && native.consumeOne) {
				await expect(
					native.incrementOne({
						model: "user",
						where: byId(id),
						increment: { name: 1 },
					}),
				).resolves.toBeNull();
				await expect(
					native.consumeOne({ model: "user", where: byId(id) }),
				).resolves.toBeNull();
			}

			const nestedDoc = await nested().get();
			expect(nestedDoc.exists).toBe(true);
			expect(nestedDoc.get("name")).toBe("nested@example.com");
			expect(
				await adapter.findOne({ model: "user", where: byId(kept.id) }),
			).toMatchObject({ name: "kept@example.com" });
		});

		it("matches nothing inside a transaction", async () => {
			const { adapter } = await auth.$context;
			const result = await adapter.transaction(async (tx) => ({
				found: await tx.findOne({ model: "user", where: byId(id) }),
				updated: await tx.update({
					model: "user",
					where: byId(id),
					update: { name: "changed" },
				}),
				count: await tx.count({ model: "user", where: byId(id) }),
			}));
			expect(result).toEqual({ found: null, updated: null, count: 0 });
			expect((await nested().get()).get("name")).toBe("nested@example.com");
		});

		it("cannot be created", async () => {
			const { adapter } = await auth.$context;
			const create = (a: Pick<typeof adapter, "create">) =>
				a.create({
					model: "user",
					data: { id, ...userData("created@example.com") },
					forceAllowId: true,
				});
			await expect(create(adapter)).rejects.toThrow(
				/is not a valid Firestore document id/,
			);
			await expect(
				adapter.transaction(async (tx) => create(tx)),
			).rejects.toThrow(/is not a valid Firestore document id/);
			expect((await nested().get()).get("name")).toBe("nested@example.com");
			const users = await db.collection(COLLECTIONS.users).get();
			expect(users.size).toBe(0);
		});
	});

	it("still accepts an id of exactly 1,500 bytes", async () => {
		const { adapter } = await auth.$context;
		const id = "é".repeat(750);
		await adapter.create({
			model: "user",
			data: { id, ...userData("long@example.com") },
			forceAllowId: true,
		});
		await expect(
			adapter.findOne({ model: "user", where: byId(id) }),
		).resolves.toMatchObject({ id, email: "long@example.com" });
	});

	it("answers an invitation lookup by such an id with 'not found'", async () => {
		const res = await auth.api.signUpEmail({
			body: {
				email: "invitee@example.com",
				password: "password-123456",
				name: "Invitee",
			},
			returnHeaders: true,
		});
		const cookie = res.headers.get("set-cookie")?.split(";")[0] ?? "";
		const headers = new Headers({ cookie });
		await expect(
			auth.api.acceptInvitation({ body: { invitationId: "a/b" }, headers }),
		).rejects.toMatchObject({ status: "BAD_REQUEST" });
		await expect(
			auth.api.getInvitation({ query: { id: "a/b" }, headers }),
		).rejects.toMatchObject({ status: "BAD_REQUEST" });
	});
});
