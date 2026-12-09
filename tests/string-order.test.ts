import type { Firestore } from "firebase-admin/firestore";
import { firestoreAdapter } from "../src";
import { initFirestore } from "../src/firestore";

// Firestore orders strings by their UTF-8 bytes, which is code point order.
// JavaScript's `<` compares UTF-16 code units, where a character above
// U+FFFF (a surrogate pair, from 0xD800) sorts before U+E000–U+FFFF. Two
// places followed JavaScript's order instead of Firestore's:
//
// - `starts_with` sent `>= v` and `< v + ""`, so every string that
//   continues `v` with a code point above U+F8FF (an emoji, a fullwidth
//   letter, `` itself) dropped out. The admin plugin's `listUsers`
//   search sends `starts_with`.
// - The in-memory sort (`findMany` with a filter and a `sortBy`, and every
//   `findMany` in a transaction) compared strings with `<`.

const COLLECTIONS = {
	users: "so_users",
	sessions: "so_sessions",
	accounts: "so_accounts",
	verificationTokens: "so_verifications",
};

async function clearAll(db: Firestore) {
	for (const name of Object.values(COLLECTIONS)) {
		const snap = await db.collection(name).get();
		await Promise.all(snap.docs.map((d) => d.ref.delete()));
	}
}

describe("strings follow Firestore's order", () => {
	const db = initFirestore({ name: "test-string-order", projectId: "test" });
	const adapter = firestoreAdapter({
		firestore: db,
		collections: COLLECTIONS,
	})({ advanced: { database: { generateId: false } } }) as any;

	afterEach(async () => {
		await clearAll(db);
	});

	async function seed(names: string[]) {
		// Ids in the order given, so a sort by id differs from a sort by name.
		let n = 0;
		for (const name of names) {
			n += 1;
			await adapter.create({
				model: "user",
				data: {
					id: `u${n}`,
					name,
					email: `u${n}@example.com`,
					emailVerified: false,
				},
				forceAllowId: true,
			});
		}
	}

	const names = (rows: any[]) => rows.map((r) => r.name);

	describe("starts_with", () => {
		const CONTINUATIONS = [
			"abc",
			"abcd",
			"abc😀",
			"abcＡ", // fullwidth A
			"abc",
			"abcz",
			"abc\u{10ffff}",
		];

		it("finds every string that starts with the prefix", async () => {
			await seed([...CONTINUATIONS, "abd", "ab", "abb😀"]);
			const rows = await adapter.findMany({
				model: "user",
				where: [{ field: "name", operator: "starts_with", value: "abc" }],
			});
			expect(names(rows).sort()).toEqual([...CONTINUATIONS].sort());
		});

		it("finds them inside a transaction", async () => {
			await seed([...CONTINUATIONS, "abd"]);
			const rows = await adapter.transaction((tx: any) =>
				tx.findMany({
					model: "user",
					where: [{ field: "name", operator: "starts_with", value: "abc" }],
				}),
			);
			expect(names(rows).sort()).toEqual([...CONTINUATIONS].sort());
		});

		it("finds strings after a prefix that ends in U+10FFFF or an emoji", async () => {
			await seed(["a\u{10ffff}", "a\u{10ffff}x", "b", "x😀", "x😀😀", "x😁"]);
			const top = await adapter.findMany({
				model: "user",
				where: [
					{ field: "name", operator: "starts_with", value: "a\u{10ffff}" },
				],
			});
			expect(names(top).sort()).toEqual(["a\u{10ffff}", "a\u{10ffff}x"]);
			const emoji = await adapter.findMany({
				model: "user",
				where: [{ field: "name", operator: "starts_with", value: "x😀" }],
			});
			expect(names(emoji).sort()).toEqual(["x😀", "x😀😀"]);
		});

		it("still matches nothing past the prefix", async () => {
			await seed(["abd", "ab", "b"]);
			const rows = await adapter.findMany({
				model: "user",
				where: [{ field: "name", operator: "starts_with", value: "abc" }],
			});
			expect(rows).toEqual([]);
		});
	});

	describe("the in-memory sort", () => {
		// Code point order: U+E000 < U+FFFF < U+1F600 (😀). UTF-16 order puts
		// 😀 (0xD83D 0xDE00) first.
		const NAMES = ["😀", "￿", "", "z"];
		const ORDER = ["z", "", "￿", "😀"];

		it("matches Firestore's own orderBy", async () => {
			await seed(NAMES);
			const firestore = await adapter.findMany({
				model: "user",
				sortBy: { field: "name", direction: "asc" },
			});
			expect(names(firestore)).toEqual(ORDER);
			const filtered = await adapter.findMany({
				model: "user",
				where: [{ field: "emailVerified", value: false }],
				sortBy: { field: "name", direction: "asc" },
			});
			expect(names(filtered)).toEqual(ORDER);
			const desc = await adapter.findMany({
				model: "user",
				where: [{ field: "emailVerified", value: false }],
				sortBy: { field: "name", direction: "desc" },
			});
			expect(names(desc)).toEqual([...ORDER].reverse());
		});

		it("sorts the same way inside a transaction", async () => {
			await seed(NAMES);
			const rows = await adapter.transaction((tx: any) =>
				tx.findMany({
					model: "user",
					sortBy: { field: "name", direction: "asc" },
				}),
			);
			expect(names(rows)).toEqual(ORDER);
		});
	});
});
