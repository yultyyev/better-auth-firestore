import { type Firestore, Timestamp } from "firebase-admin/firestore";
import { firestoreAdapter } from "../src";
import { initFirestore } from "../src/firestore";

// Filters that found the wrong documents or failed because of what a document
// stores or how long an `in` list is
// (https://github.com/yultyyev/better-auth-firestore/issues/130).

const COLLECTION = "sv_items";
const testSchemaPlugin = {
	id: "sv-test-schema",
	schema: {
		item: {
			modelName: COLLECTION,
			fields: {
				key: { type: "string", required: true },
				color: { type: "string", required: false },
				size: { type: "string", required: false },
				label: { type: "string", required: false },
				// `json`: the factory hands the adapter `string[]` as JSON text.
				tags: { type: "json", required: false },
				scores: { type: "json", required: false },
			},
		},
	},
} as const;

const db: Firestore = initFirestore({
	name: "test-stored-values",
	projectId: "test",
});
const items = db.collection(COLLECTION);
const adapter = firestoreAdapter({ firestore: db })({
	plugins: [testSchemaPlugin],
}) as any;

const model = "item";
const ids = (rows: any[]) => rows.map((r) => r.id).sort();

afterEach(async () => {
	const snap = await items.get();
	await Promise.all(snap.docs.map((d) => d.ref.delete()));
});

describe.each([
	["plain adapter", (fn: (on: any) => Promise<any>) => fn(adapter)],
	[
		"transaction adapter",
		(fn: (on: any) => Promise<any>) => adapter.transaction(fn),
	],
])("where clauses on stored values, %s", (_name, run) => {
	describe("a document whose body holds another `id`", () => {
		const byKey = [{ field: "key", value: "k" }];

		beforeEach(async () => {
			await items.doc("real").set({ key: "k", id: "other" });
		});

		it("is returned with its document id", async () => {
			const found = await run(async (on) => ({
				one: await on.findOne({ model, where: byKey }),
				many: await on.findMany({ model, where: byKey }),
				all: await on.findMany({ model }),
				updated: await on.update({
					model,
					where: byKey,
					update: { color: "red" },
				}),
			}));
			expect(found.one.id).toBe("real");
			expect(ids(found.many)).toEqual(["real"]);
			expect(ids(found.all)).toEqual(["real"]);
			expect(found.updated.id).toBe("real");
		});

		it("is matched by its document id only", async () => {
			const count = (operator: string, value: unknown) =>
				run((on) =>
					on.count({
						model,
						where: [...byKey, { field: "id", operator, value }],
					}),
				);
			expect(await count("ne", "real")).toBe(0);
			expect(await count("ne", "other")).toBe(1);
			expect(await count("not_in", ["real"])).toBe(0);
		});

		it("is not deleted by a filter that also asks for the other id", async () => {
			const where = [
				{ field: "id", value: "real" },
				{ field: "id", value: "other" },
			];
			expect(await run((on) => on.deleteMany({ model, where }))).toBe(0);
			expect((await items.doc("real").get()).exists).toBe(true);
		});
	});

	describe("arrays compared in memory", () => {
		beforeEach(async () => {
			await items.doc("a").set({ key: "k", tags: ["x", "y"], scores: [1, 2] });
			await items.doc("b").set({ key: "k", tags: ["y", "x"], scores: [1] });
		});

		it.each([
			["tags", ["x", "y"], ["a"]],
			["tags", ["x"], []],
			["scores", [1, 2], ["a"]],
			["scores", ["1", "2"], []],
		])(
			"`%s eq %j` next to an id matches the same array",
			async (field, value, expected) => {
				const where = [
					{ field: "id", operator: "in", value: ["a", "b"] },
					{ field, value },
				];
				const many = await run((on) => on.findMany({ model, where }));
				expect(ids(many)).toEqual(expected);
			},
		);

		it("keeps a date in an array apart from its number", async () => {
			await items.doc("a").update({ scores: [Timestamp.fromMillis(5)] });
			const count = (value: unknown) =>
				run((on) =>
					on.count({
						model,
						where: [
							{ field: "id", value: "a" },
							{ field: "scores", value },
						],
					}),
				);
			expect(await count([5])).toBe(0);
			expect(await count([new Date(5)])).toBe(1);
		});

		it("`ne` leaves out the document with the same array", async () => {
			const where = [
				{ field: "key", value: "k" },
				{ field: "tags", operator: "ne", value: ["x", "y"] },
			];
			const many = await run((on) => on.findMany({ model, where }));
			expect(ids(many)).toEqual(["b"]);
		});
	});

	// Firestore allows 100 filters and sort orders per query, counted after it
	// expands `in`: four conditions with 30 values are 120 filters.
	it.each([25, 30, 60])(
		"reads an `in` of %i values next to three equalities",
		async (length) => {
			const same = { key: "k", color: "red", size: "s" };
			const labels = Array.from({ length }, (_, i) => `label-${i}`);
			const last = `label-${length - 1}`;
			await items.doc("first").set({ ...same, label: "label-0" });
			await items.doc("last").set({ ...same, label: last });
			await items.doc("size").set({ ...same, label: last, size: "m" });
			await items.doc("label").set({ ...same, label: "unlisted" });
			const where = [
				...Object.entries(same).map(([field, value]) => ({ field, value })),
				{ field: "label", operator: "in", value: labels },
			];
			const found = await run(async (on) => ({
				many: await on.findMany({ model, where }),
				count: await on.count({ model, where }),
			}));
			expect(ids(found.many)).toEqual(["first", "last"]);
			expect(found.count).toBe(2);
		},
		20_000,
	);
});

describe("where clauses on values staged in a transaction", () => {
	it("finds a staged array by its value", async () => {
		await items.doc("a").set({ key: "k", tags: ["x"] });
		const where = [{ field: "tags", value: ["y", "z"] }];
		const found = await adapter.transaction(async (tx: any) => {
			await tx.update({
				model,
				where: [{ field: "id", value: "a" }],
				update: { tags: ["y", "z"] },
			});
			return tx.findMany({ model, where });
		});
		expect(ids(found)).toEqual(["a"]);
	});

	it("keeps the document id when updates carry another `id`", async () => {
		await items.doc("real").set({ key: "k" });
		const byKey = [{ field: "key", value: "k" }];
		const found = await adapter.transaction(async (tx: any) => {
			const update = { id: "other", color: "red" };
			await tx.update({ model, where: byKey, update });
			await tx.update({ model, where: byKey, update });
			return {
				one: await tx.findOne({ model, where: byKey }),
				count: await tx.count({
					model,
					where: [...byKey, { field: "id", operator: "ne", value: "real" }],
				}),
			};
		});
		expect(found.one.id).toBe("real");
		expect(found.count).toBe(0);
	});
});
