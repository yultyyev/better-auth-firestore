import type { Firestore } from "firebase-admin/firestore";
import { firestoreAdapter } from "../src";
import { initFirestore } from "../src/firestore";

// Inside `adapter.transaction`, writes are staged and flushed at commit, so
// a read sends its filter to Firestore, which still holds the committed
// documents. Staged creates were matched in memory and documents Firestore
// returned were re-checked against their staged state, but a staged update
// that moves a document *into* the filter was never seen: Firestore didn't
// return the document, and nothing else looked at it.

const COLLECTIONS = {
	users: "tsu_users",
	sessions: "tsu_sessions",
	accounts: "tsu_accounts",
	verificationTokens: "tsu_verifications",
};

// A model with a number field for `incrementOne`, as in increment-one.test.ts.
const COUNTER_COLLECTION = "tsu_counters";
const testSchemaPlugin = {
	id: "tsu-test-schema",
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

async function clearAll(db: Firestore) {
	for (const name of [...Object.values(COLLECTIONS), COUNTER_COLLECTION]) {
		const snap = await db.collection(name).get();
		await Promise.all(snap.docs.map((d) => d.ref.delete()));
	}
}

describe("transaction reads see staged updates", () => {
	const db = initFirestore({ name: "test-tx-staged", projectId: "test" });
	const adapter = firestoreAdapter({
		firestore: db,
		collections: COLLECTIONS,
	})({
		advanced: { database: { generateId: false } },
		plugins: [testSchemaPlugin],
	}) as any;

	afterEach(async () => {
		await clearAll(db);
	});

	async function seedUser(id: string, name: string) {
		await adapter.create({
			model: "user",
			data: { id, name, email: `${id}@example.com`, emailVerified: false },
			forceAllowId: true,
		});
	}

	const rename = (tx: any, id: string, name: string) =>
		tx.update({
			model: "user",
			where: [{ field: "id", value: id }],
			update: { name },
		});

	it("finds a document by the value a staged update gave it (equality)", async () => {
		await seedUser("u1", "old");
		const seen = await adapter.transaction(async (tx: any) => {
			await rename(tx, "u1", "new");
			return {
				byNew: await tx.findOne({
					model: "user",
					where: [{ field: "name", value: "new" }],
				}),
				byOld: await tx.findOne({
					model: "user",
					where: [{ field: "name", value: "old" }],
				}),
			};
		});
		expect(seen.byNew?.id).toBe("u1");
		expect(seen.byNew?.name).toBe("new");
		expect(seen.byOld).toBeNull();
	});

	it("lists, counts and updates it, each document once", async () => {
		await seedUser("u1", "old");
		await seedUser("u2", "new");
		await seedUser("u3", "other");
		const seen = await adapter.transaction(async (tx: any) => {
			await rename(tx, "u1", "new");
			const where = [{ field: "name", value: "new" }];
			const many = await tx.findMany({ model: "user", where });
			const count = await tx.count({ model: "user", where });
			const updated = await tx.updateMany({
				model: "user",
				where,
				update: { image: "x.png" },
			});
			return { ids: many.map((r: any) => r.id).sort(), count, updated };
		});
		expect(seen.ids).toEqual(["u1", "u2"]);
		expect(seen.count).toBe(2);
		expect(seen.updated).toBe(2);
		const u1 = await db.collection(COLLECTIONS.users).doc("u1").get();
		expect(u1.get("name")).toBe("new");
		expect(u1.get("image")).toBe("x.png");
	});

	it("keeps the order of documents Firestore already returns", async () => {
		await seedUser("u1", "same");
		await seedUser("u2", "same");
		await seedUser("u3", "same");
		const where = [{ field: "name", value: "same" }];
		const orders = await adapter.transaction(async (tx: any) => {
			const ids = async () =>
				(await tx.findMany({ model: "user", where })).map((r: any) => r.id);
			const before = await ids();
			await tx.update({
				model: "user",
				where: [{ field: "id", value: before[1] }],
				update: { image: "x.png" },
			});
			return { before, after: await ids() };
		});
		expect(orders.after).toEqual(orders.before);
	});

	it("finds a document moved into a range filter", async () => {
		await seedUser("u1", "aaa");
		const found = await adapter.transaction(async (tx: any) => {
			await rename(tx, "u1", "zzz");
			return tx.findMany({
				model: "user",
				where: [{ field: "name", operator: "gt", value: "m" }],
			});
		});
		expect(found.map((r: any) => r.id)).toEqual(["u1"]);
	});

	it("finds a document moved into a starts_with filter", async () => {
		await seedUser("u1", "Bob");
		const found = await adapter.transaction(async (tx: any) => {
			await rename(tx, "u1", "Alice");
			return tx.findMany({
				model: "user",
				where: [{ field: "name", operator: "starts_with", value: "Al" }],
			});
		});
		expect(found.map((r: any) => r.id)).toEqual(["u1"]);
	});

	it("finds it through either side of an OR", async () => {
		await seedUser("u1", "old");
		const found = await adapter.transaction(async (tx: any) => {
			await rename(tx, "u1", "new");
			return tx.findMany({
				model: "user",
				where: [
					{ field: "email", value: "nobody@example.com", connector: "OR" },
					{ field: "name", value: "new", connector: "OR" },
				],
			});
		});
		expect(found.map((r: any) => r.id)).toEqual(["u1"]);
	});

	it("doesn't find a document updated and then deleted", async () => {
		await seedUser("u1", "old");
		const found = await adapter.transaction(async (tx: any) => {
			await rename(tx, "u1", "new");
			await tx.delete({ model: "user", where: [{ field: "id", value: "u1" }] });
			return tx.findOne({
				model: "user",
				where: [{ field: "name", value: "new" }],
			});
		});
		expect(found).toBeNull();
	});

	it("leaves out a document a second update moved back out", async () => {
		await seedUser("u1", "old");
		const found = await adapter.transaction(async (tx: any) => {
			await rename(tx, "u1", "new");
			await rename(tx, "u1", "newer");
			return tx.findOne({
				model: "user",
				where: [{ field: "name", value: "new" }],
			});
		});
		expect(found).toBeNull();
	});

	it("finds it with incrementOne guarded by the updated field", async () => {
		await adapter.create({
			model: "counter",
			data: { id: "c1", key: "k", count: 0, status: "pending" },
			forceAllowId: true,
		});
		const incremented = await adapter.transaction(async (tx: any) => {
			await tx.update({
				model: "counter",
				where: [{ field: "id", value: "c1" }],
				update: { status: "open" },
			});
			return tx.incrementOne({
				model: "counter",
				where: [{ field: "status", value: "open" }],
				increment: { count: 1 },
			});
		});
		expect(incremented?.id).toBe("c1");
		expect(incremented?.count).toBe(1);
		const stored = await db.collection(COUNTER_COLLECTION).doc("c1").get();
		expect(stored.get("count")).toBe(1);
		expect(stored.get("status")).toBe("open");
	});
});
