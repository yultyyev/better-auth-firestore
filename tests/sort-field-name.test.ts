import type { Firestore } from "firebase-admin/firestore";
import { firestoreAdapter } from "../src";
import { initFirestore } from "../src/firestore";

// The adapter factory maps `where` fields and data keys to their configured
// `fieldName` before calling the adapter, but passes `sortBy.field` as the
// schema field name. The adapter has to map it itself, the way Better Auth's
// MongoDB adapter does with `getFieldName`. Before it did, a renamed field
// (`user.fields.image: "avatar"`) was sorted by `image`, which no document
// has, so every sort fell back to document id order.

const COLLECTIONS = {
	users: "sfn_users",
	sessions: "sfn_sessions",
	accounts: "sfn_accounts",
	verificationTokens: "sfn_verifications",
};

async function clearAll(db: Firestore) {
	for (const name of Object.values(COLLECTIONS)) {
		const snap = await db.collection(name).get();
		await Promise.all(snap.docs.map((d) => d.ref.delete()));
	}
}

// Ids run opposite to the avatar order, so id order is the wrong answer.
const USERS = [
	{ id: "u1", name: "Cy", email: "cy@example.com", image: "c.png" },
	{ id: "u2", name: "Bo", email: "bo@example.com", image: "b.png" },
	{ id: "u3", name: "Al", email: "al@example.com", image: "a.png" },
];

describe("findMany maps sortBy.field to its configured fieldName", () => {
	const db = initFirestore({ name: "test-sort-field-name", projectId: "test" });

	afterEach(async () => {
		await clearAll(db);
	});

	function makeAdapter(namingStrategy: "default" | "snake_case" = "default") {
		return firestoreAdapter({
			firestore: db,
			collections: COLLECTIONS,
			namingStrategy,
		})({
			user: { fields: { image: "avatarUrl" } },
			advanced: { database: { generateId: false } },
		}) as any;
	}

	async function seed(adapter: any) {
		for (const user of USERS) {
			await adapter.create({
				model: "user",
				data: { ...user, emailVerified: false },
				forceAllowId: true,
			});
		}
	}

	const names = (rows: any[]) => rows.map((r) => r.name);

	it("stores the renamed field under its fieldName", async () => {
		const adapter = makeAdapter();
		await seed(adapter);
		const doc = await db.collection(COLLECTIONS.users).doc("u3").get();
		expect(doc.get("avatarUrl")).toBe("a.png");
		expect(doc.get("image")).toBeUndefined();
	});

	it("sorts an unfiltered findMany by the renamed field (Firestore sort)", async () => {
		const adapter = makeAdapter();
		await seed(adapter);
		const asc = await adapter.findMany({
			model: "user",
			sortBy: { field: "image", direction: "asc" },
		});
		expect(names(asc)).toEqual(["Al", "Bo", "Cy"]);
		const desc = await adapter.findMany({
			model: "user",
			sortBy: { field: "image", direction: "desc" },
		});
		expect(names(desc)).toEqual(["Cy", "Bo", "Al"]);
	});

	it("pages an unfiltered sort by the renamed field", async () => {
		const adapter = makeAdapter();
		await seed(adapter);
		const page = await adapter.findMany({
			model: "user",
			sortBy: { field: "image", direction: "asc" },
			limit: 2,
		});
		expect(names(page)).toEqual(["Al", "Bo"]);
		const next = await adapter.findMany({
			model: "user",
			sortBy: { field: "image", direction: "asc" },
			limit: 2,
			offset: 2,
		});
		expect(names(next)).toEqual(["Cy"]);
	});

	it("sorts a filtered findMany by the renamed field (in-memory sort)", async () => {
		const adapter = makeAdapter();
		await seed(adapter);
		const rows = await adapter.findMany({
			model: "user",
			where: [{ field: "emailVerified", value: false }],
			sortBy: { field: "image", direction: "asc" },
		});
		expect(names(rows)).toEqual(["Al", "Bo", "Cy"]);
	});

	it("sorts by the renamed field inside a transaction", async () => {
		const adapter = makeAdapter();
		await seed(adapter);
		const rows = await adapter.transaction((tx: any) =>
			tx.findMany({
				model: "user",
				sortBy: { field: "image", direction: "desc" },
			}),
		);
		expect(names(rows)).toEqual(["Cy", "Bo", "Al"]);
	});

	// snake_case renames only the core fields it knows; a custom fieldName is
	// stored as it is.
	it("sorts by the renamed field with the snake_case naming strategy", async () => {
		const adapter = makeAdapter("snake_case");
		await seed(adapter);
		const doc = await db.collection(COLLECTIONS.users).doc("u3").get();
		expect(doc.get("avatarUrl")).toBe("a.png");
		expect(doc.get("email_verified")).toBe(false);
		const rows = await adapter.findMany({
			model: "user",
			sortBy: { field: "image", direction: "asc" },
		});
		expect(names(rows)).toEqual(["Al", "Bo", "Cy"]);
	});

	it("accepts the fieldName itself as the sort field", async () => {
		const adapter = makeAdapter();
		await seed(adapter);
		const rows = await adapter.findMany({
			model: "user",
			sortBy: { field: "avatarUrl", direction: "asc" },
		});
		expect(names(rows)).toEqual(["Al", "Bo", "Cy"]);
	});

	it("still sorts by a field the schema doesn't know, as before", async () => {
		const adapter = makeAdapter();
		await seed(adapter);
		const rows = await adapter.findMany({
			model: "user",
			sortBy: { field: "notInSchema", direction: "asc" },
		});
		// Nobody has the field, so the sort falls back to document id order.
		expect(rows.map((r: any) => r.id)).toEqual(["u1", "u2", "u3"]);
	});

	// A fieldName the adapter knows as a snake_case alias of a core field is
	// stored, and read back, under the core field's name.
	it("sorts in memory by a field renamed to a known snake_case alias", async () => {
		const adapter = firestoreAdapter({
			firestore: db,
			collections: COLLECTIONS,
		})({
			user: { fields: { emailVerified: "email_verified" } },
			advanced: { database: { generateId: false } },
		}) as any;
		for (const [user, verified] of [
			[USERS[0], true],
			[USERS[1], false],
			[USERS[2], false],
		] as const) {
			await adapter.create({
				model: "user",
				data: { ...user, emailVerified: verified },
				forceAllowId: true,
			});
		}
		const where = [{ field: "name", operator: "ne", value: "nobody" }];
		const sortBy = { field: "emailVerified", direction: "desc" };
		const expected = ["Cy", "Al", "Bo"];
		expect(
			names(await adapter.findMany({ model: "user", where, sortBy })),
		).toEqual(expected);
		expect(
			names(
				await adapter.transaction((tx: any) =>
					tx.findMany({ model: "user", where, sortBy }),
				),
			),
		).toEqual(expected);
	});
});
