import { Firestore, Query, Transaction } from "firebase-admin/firestore";
import { firestoreAdapter } from "../src";
import { initFirestore } from "../src/firestore";

// Better Auth's where clause is flat: every AND clause must match and, if any
// clause is OR-connected, at least one of those must match too, wherever they
// stand in the list. The adapter used to start a new alternative at every
// `connector: "OR"`, so `[image == keep, OR name == Alice, OR name == Bob]`
// also returned (and `updateMany` / `deleteMany` also wrote) every document
// with that image and every Alice and Bob. `@better-auth/test-utils` covers
// `findMany` since 1.7.32; these tests cover every method, plain and in a
// transaction, on every supported Better Auth version.

const COLLECTIONS = {
	users: "mw_users",
	sessions: "mw_sessions",
	accounts: "mw_accounts",
	verificationTokens: "mw_verifications",
};

// A model with a number field for `incrementOne`, as in increment-one.test.ts.
const COUNTER_COLLECTION = "mw_counters";
const testSchemaPlugin = {
	id: "mw-test-schema",
	schema: {
		counter: {
			modelName: COUNTER_COLLECTION,
			fields: {
				key: { type: "string", required: true },
				count: { type: "number", required: false },
				status: { type: "string", required: false },
			},
		},
	},
} as const;

const KEEP = "keep.png";
const OTHER = "other.png";

const image = (value: string) => ({ field: "image", value });
const orName = (value: string) => ({
	field: "name",
	value,
	connector: "OR" as const,
});

async function clearAll(db: Firestore) {
	for (const name of [...Object.values(COLLECTIONS), COUNTER_COLLECTION]) {
		const snap = await db.collection(name).get();
		await Promise.all(snap.docs.map((d) => d.ref.delete()));
	}
}

const db = initFirestore({ name: "test-mixed-where", projectId: "test" });
const adapter = firestoreAdapter({
	firestore: db,
	collections: COLLECTIONS,
})({
	advanced: { database: { generateId: false } },
	plugins: [testSchemaPlugin],
}) as any;

const createUser = (on: any, id: string, name: string, img: string) =>
	on.create({
		model: "user",
		data: {
			id,
			name,
			image: img,
			email: `${id}@example.com`,
			emailVerified: false,
		},
		forceAllowId: true,
	});

/** The ids of the stored users whose `field` is `value`. */
async function storedUsers(field: string, value: unknown): Promise<string[]> {
	const snap = await db
		.collection(COLLECTIONS.users)
		.where(field, "==", value)
		.get();
	return snap.docs.map((d) => d.id).sort();
}

const ids = (rows: any[]) => rows.map((r) => r.id).sort();

afterEach(async () => {
	await clearAll(db);
});

describe.each([
	["plain adapter", (fn: (on: any) => Promise<any>) => fn(adapter)],
	[
		"transaction adapter",
		(fn: (on: any) => Promise<any>) => adapter.transaction(fn),
	],
])("mixed AND/OR where clauses, %s", (_name, run) => {
	beforeEach(async () => {
		await createUser(adapter, "keep-alice", "Alice", KEEP);
		await createUser(adapter, "keep-bob", "Bob", KEEP);
		await createUser(adapter, "keep-carol", "Carol", KEEP);
		await createUser(adapter, "other-alice", "Alice", OTHER);
		await createUser(adapter, "other-bob", "Bob", OTHER);
		await createUser(adapter, "other-carol", "Carol", OTHER);
	});

	it.each([
		["first", [image(KEEP), orName("Alice"), orName("Bob")]],
		["in the middle", [orName("Alice"), image(KEEP), orName("Bob")]],
		["last", [orName("Alice"), orName("Bob"), image(KEEP)]],
	])(
		"finds and counts the same documents with the AND clause %s",
		async (_position, where) => {
			const found = await run(async (on) => ({
				many: await on.findMany({ model: "user", where }),
				count: await on.count({ model: "user", where }),
			}));
			expect(ids(found.many)).toEqual(["keep-alice", "keep-bob"]);
			expect(found.count).toBe(2);
		},
	);

	it("needs every AND clause", async () => {
		const where = [
			image(KEEP),
			orName("Alice"),
			orName("Bob"),
			{ field: "email", value: "keep-bob@example.com" },
		];
		const many = await run((on) => on.findMany({ model: "user", where }));
		expect(ids(many)).toEqual(["keep-bob"]);
	});

	it("needs a lone OR clause too", async () => {
		const where = [image(KEEP), orName("Bob")];
		const found = await run(async (on) => ({
			many: await on.findMany({ model: "user", where }),
			sorted: await on.findMany({
				model: "user",
				where,
				limit: 1,
				sortBy: { field: "name", direction: "asc" },
			}),
			count: await on.count({ model: "user", where }),
		}));
		expect(ids(found.many)).toEqual(["keep-bob"]);
		expect(ids(found.sorted)).toEqual(["keep-bob"]);
		expect(found.count).toBe(1);
	});

	it("applies to conditions checked by id and in memory", async () => {
		const where = [
			{ field: "id", operator: "in", value: ["keep-alice", "keep-carol"] },
			{ field: "name", operator: "contains", value: "lic", connector: "OR" },
			{ field: "id", value: "keep-bob", connector: "OR" },
		];
		const many = await run((on) => on.findMany({ model: "user", where }));
		expect(ids(many)).toEqual(["keep-alice"]);
	});

	it.each([
		[
			"by id",
			{ field: "id", operator: "in", value: ["keep-alice", "keep-carol"] },
		],
		["by a range", { field: "image", operator: "gte", value: KEEP }],
	])(
		"reads the documents an AND clause selects %s once, not once per OR clause",
		async (_how, and) => {
			const reads = [
				vi.spyOn(Firestore.prototype, "getAll"),
				vi.spyOn(Query.prototype, "get"),
				vi.spyOn(Transaction.prototype, "getAll"),
				vi.spyOn(Transaction.prototype, "get"),
			];
			try {
				const where = [
					and,
					...["Ali", "Bo", "nobody"].map((value) => ({
						field: "name",
						operator: "starts_with",
						value,
						connector: "OR",
					})),
				];
				const many = await run((on) => on.findMany({ model: "user", where }));
				expect(ids(many)).toContain("keep-alice");
				const calls = reads.map((read) => read.mock.calls.length);
				expect(calls.reduce((a, b) => a + b)).toBe(1);
			} finally {
				for (const read of reads) read.mockRestore();
			}
		},
	);

	it("findOne, update and delete pick the document that matches both parts", async () => {
		const where = [image(KEEP), orName("Bob"), orName("nobody")];
		const one = await run((on) => on.findOne({ model: "user", where }));
		expect(one?.id).toBe("keep-bob");

		const updated = await run((on) =>
			on.update({ model: "user", where, update: { emailVerified: true } }),
		);
		expect(updated?.id).toBe("keep-bob");
		expect(await storedUsers("emailVerified", true)).toEqual(["keep-bob"]);

		await run((on) => on.delete({ model: "user", where }));
		expect(await storedUsers("image", KEEP)).toEqual([
			"keep-alice",
			"keep-carol",
		]);
		expect(await storedUsers("image", OTHER)).toHaveLength(3);
	});

	it("findOne, update and delete leave a document that matches one part alone", async () => {
		const where = [image(KEEP), orName("nobody"), orName("no one")];
		const result = await run(async (on) => {
			const one = await on.findOne({ model: "user", where });
			const updated = await on.update({
				model: "user",
				where,
				update: { emailVerified: true },
			});
			await on.delete({ model: "user", where });
			return { one, updated };
		});
		expect(result).toEqual({ one: null, updated: null });
		expect(await storedUsers("emailVerified", false)).toHaveLength(6);
	});

	it("updateMany writes only documents that match both parts", async () => {
		const where = [image(KEEP), orName("Alice"), orName("Bob")];
		const updated = await run((on) =>
			on.updateMany({ model: "user", where, update: { emailVerified: true } }),
		);
		expect(updated).toBe(2);
		expect(await storedUsers("emailVerified", true)).toEqual([
			"keep-alice",
			"keep-bob",
		]);
	});

	it("deleteMany deletes only documents that match both parts", async () => {
		const where = [image(KEEP), orName("Alice"), orName("Bob")];
		const deleted = await run((on) => on.deleteMany({ model: "user", where }));
		expect(deleted).toBe(2);
		expect(await storedUsers("emailVerified", false)).toEqual([
			"keep-carol",
			"other-alice",
			"other-bob",
			"other-carol",
		]);
	});

	it("incrementOne and consumeOne need both parts of their guard", async () => {
		const counter = db.collection(COUNTER_COLLECTION).doc("c1");
		await counter.set({ key: "k", count: 1, status: "used" });
		const guard = (...statuses: string[]) => [
			{ field: "key", value: "k" },
			...statuses.map((value) => ({
				field: "status",
				value,
				connector: "OR" as const,
			})),
		];
		const increment = (where: unknown) =>
			run((on) =>
				on.incrementOne({ model: "counter", where, increment: { count: 1 } }),
			);
		const consume = (where: unknown) =>
			run((on) => on.consumeOne({ model: "counter", where }));

		expect(await increment(guard("pending", "approved"))).toBeNull();
		expect(await consume(guard("pending", "approved"))).toBeNull();
		expect((await counter.get()).get("count")).toBe(1);

		expect((await increment(guard("pending", "used")))?.count).toBe(2);
		expect((await consume(guard("pending", "used")))?.id).toBe("c1");
		expect((await counter.get()).exists).toBe(false);
	});
});

describe("mixed AND/OR where clauses on staged writes", () => {
	const where = [image(KEEP), orName("Alice"), orName("Bob")];

	it("matches a staged create only on both parts", async () => {
		const found = await adapter.transaction(async (tx: any) => {
			await createUser(tx, "keep-alice", "Alice", KEEP);
			await createUser(tx, "keep-carol", "Carol", KEEP);
			await createUser(tx, "other-bob", "Bob", OTHER);
			return {
				many: await tx.findMany({ model: "user", where }),
				count: await tx.count({ model: "user", where }),
			};
		});
		expect(ids(found.many)).toEqual(["keep-alice"]);
		expect(found.count).toBe(1);
	});

	it("follows a staged update into and out of the filter", async () => {
		await createUser(adapter, "in", "Bob", OTHER);
		await createUser(adapter, "out", "Alice", KEEP);
		await createUser(adapter, "switched", "Alice", KEEP);
		const found = await adapter.transaction(async (tx: any) => {
			const update = (id: string, data: Record<string, unknown>) =>
				tx.update({
					model: "user",
					where: [{ field: "id", value: id }],
					update: data,
				});
			await update("in", { image: KEEP });
			await update("out", { name: "Carol" });
			await update("switched", { name: "Bob" });
			return tx.findMany({ model: "user", where });
		});
		expect(ids(found)).toEqual(["in", "switched"]);
	});
});
