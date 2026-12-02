import { betterAuth } from "better-auth";
import { organization } from "better-auth/plugins";
import type { Firestore } from "firebase-admin/firestore";
import { firestoreAdapter } from "../src";
import { initFirestore } from "../src/firestore";

// Firestore document ids have constraints
// (https://firebase.google.com/docs/firestore/quotas#collections_documents_and_fields):
// no `/`, not `.` or `..`, not `__.*__`, valid UTF-8, at most 1,500 bytes.
// `__id<n>__` (n a nonzero signed 64-bit integer) is the `__.*__` id that
// Firestore documents: an imported Datastore entity with a numeric id.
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

// `reaches`: the document, under the users collection, that
// `collection.doc(id)` names for this id. A lookup must not touch it.
const INVALID_IDS: { label: string; id: string; reaches?: string }[] = [
	{ label: "a slash", id: "a/b" },
	{ label: "an empty segment", id: "a//b" },
	{ label: "a trailing slash", id: "a/", reaches: "a" },
	{
		label: "a multi-segment path",
		id: "u1/orders/o1",
		reaches: "u1/orders/o1",
	},
	{ label: "`.`", id: "." },
	{ label: "`..`", id: ".." },
	{ label: "a reserved `__.*__` name", id: "__id__" },
	{ label: "a reserved name with a line break", id: "__a\nb__" },
	{ label: "a zero numeric id", id: "__id0__" },
	{ label: "a numeric id with a leading zero", id: "__id01__" },
	{ label: "a numeric id past 64 bits", id: "__id9223372036854775808__" },
	{ label: "a lone surrogate", id: "a\uD800b", reaches: "a\uFFFDb" },
	{ label: "more than 1,500 bytes", id: "é".repeat(751) },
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

	describe.each(INVALID_IDS)("an id with $label", ({ id, reaches }) => {
		const decoy = () =>
			reaches ? db.collection(COLLECTIONS.users).doc(reaches) : undefined;
		const expectDecoyUntouched = async () => {
			const ref = decoy();
			if (!ref) return;
			const snap = await ref.get();
			expect(snap.exists).toBe(true);
			expect(snap.get("name")).toBe("decoy@example.com");
		};

		beforeEach(async () => {
			await decoy()?.set(userData("decoy@example.com"));
		});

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

			await expectDecoyUntouched();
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
			await expectDecoyUntouched();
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
			await expectDecoyUntouched();
			const created = await db
				.collection(COLLECTIONS.users)
				.where("email", "==", "created@example.com")
				.get();
			expect(created.size).toBe(0);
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

	it.each(["__id123__", "__id-1__", "__id9223372036854775807__", "____"])(
		"reads and creates the id %s, which Firestore accepts",
		async (id) => {
			const { adapter } = await auth.$context;
			await adapter.create({
				model: "user",
				data: { id, ...userData("datastore@example.com") },
				forceAllowId: true,
			});
			await expect(
				adapter.findOne({ model: "user", where: byId(id) }),
			).resolves.toMatchObject({ id, email: "datastore@example.com" });
			await expect(
				adapter.findMany({
					model: "user",
					where: [{ field: "id", operator: "in", value: [id, "__id__"] }],
				}),
			).resolves.toEqual([expect.objectContaining({ id })]);
		},
	);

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
