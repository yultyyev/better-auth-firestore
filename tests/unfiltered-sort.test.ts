import { betterAuth } from "better-auth";
import { admin } from "better-auth/plugins";
import type { Firestore } from "firebase-admin/firestore";
import { firestoreAdapter } from "../src";
import { initFirestore } from "../src/firestore";

// Firestore's `orderBy(field)` only returns documents that have the field
// (https://firebase.google.com/docs/firestore/query-data/order-limit-data#limitations),
// and a document id is not a field at all. The adapter never writes
// `undefined`, so an optional field nobody set is missing. A `findMany` with
// a `sortBy` and no `where` — the admin plugin's `listUsers` — therefore lost
// every user without the sort field, and every user when sorted by `id`,
// while `count` still reported them all.

const COLLECTIONS = {
	users: "sort_users",
	sessions: "sort_sessions",
	accounts: "sort_accounts",
	verificationTokens: "sort_verifications",
};

async function clearAll(db: Firestore) {
	for (const name of Object.values(COLLECTIONS)) {
		const snap = await db.collection(name).get();
		await Promise.all(snap.docs.map((d) => d.ref.delete()));
	}
}

/** Records the `limit()` calls the adapter makes on its collections. */
function recordingLimits(db: Firestore, limits: number[]): Firestore {
	const wrapQuery = (q: any): any =>
		new Proxy(q, {
			get(target, prop) {
				const value = Reflect.get(target, prop, target);
				if (typeof value !== "function") return value;
				return (...args: any[]) => {
					if (prop === "limit") limits.push(Number(args[0]));
					const out = value.apply(target, args);
					return out && typeof out === "object" && "limit" in out
						? wrapQuery(out)
						: out;
				};
			},
		});
	return new Proxy(db, {
		get(target, prop) {
			const value = Reflect.get(target, prop, target);
			if (typeof value !== "function") return value;
			return (...args: any[]) => {
				const out = value.apply(target, args);
				return prop === "collection" ? wrapQuery(out) : out;
			};
		},
	}) as Firestore;
}

describe("findMany with a sortBy and no where keeps every document", () => {
	const db = initFirestore({ name: "test-sort", projectId: "test" });
	const limits: number[] = [];
	const auth = betterAuth({
		database: firestoreAdapter({
			firestore: recordingLimits(db, limits),
			collections: COLLECTIONS,
		}),
		emailAndPassword: { enabled: true },
		plugins: [admin()],
		secret: "test-secret-not-for-prod",
		baseURL: "http://localhost",
	});

	afterEach(async () => {
		await clearAll(db);
		limits.length = 0;
	});

	// Seeded through the factory-wrapped adapter, as Better Auth writes them;
	// `image` is optional, so the user who has none has no `image` field.
	async function seedUsers() {
		const { adapter, internalAdapter } = await auth.$context;
		const create = (data: Record<string, unknown>) =>
			adapter.create<{ id: string }>({ model: "user", data });
		const withImage = await create({
			email: "a@example.com",
			name: "A",
			image: "https://example.com/a.png",
		});
		const withoutImage = await create({ email: "b@example.com", name: "B" });
		const withImage2 = await create({
			email: "c@example.com",
			name: "C",
			image: "https://example.com/c.png",
		});
		return { internalAdapter, withImage, withoutImage, withImage2 };
	}

	it("sorting by a field some users lack returns all of them, missing first ascending", async () => {
		const { internalAdapter, withImage, withoutImage, withImage2 } =
			await seedUsers();
		expect(await internalAdapter.countTotalUsers()).toBe(3);

		const asc = await internalAdapter.listUsers(undefined, undefined, {
			field: "image",
			direction: "asc",
		});
		expect(asc.map((u) => u.id)).toEqual([
			withoutImage.id,
			withImage.id,
			withImage2.id,
		]);

		const desc = await internalAdapter.listUsers(undefined, undefined, {
			field: "image",
			direction: "desc",
		});
		expect(desc.map((u) => u.id)).toEqual([
			withImage2.id,
			withImage.id,
			withoutImage.id,
		]);
	});

	it("sorting by id returns every user in id order", async () => {
		const { internalAdapter, withImage, withoutImage, withImage2 } =
			await seedUsers();
		const ids = [withImage.id, withoutImage.id, withImage2.id].sort();

		const asc = await internalAdapter.listUsers(undefined, undefined, {
			field: "id",
			direction: "asc",
		});
		expect(asc.map((u) => u.id)).toEqual(ids);

		const desc = await internalAdapter.listUsers(undefined, undefined, {
			field: "id",
			direction: "desc",
		});
		expect(desc.map((u) => u.id)).toEqual([...ids].reverse());
	});

	it("pages cover every user exactly once, for either sort", async () => {
		const { internalAdapter } = await seedUsers();
		for (const field of ["image", "id"]) {
			for (const direction of ["asc", "desc"] as const) {
				const first = await internalAdapter.listUsers(2, undefined, {
					field,
					direction,
				});
				const second = await internalAdapter.listUsers(2, 2, {
					field,
					direction,
				});
				const all = await internalAdapter.listUsers(undefined, undefined, {
					field,
					direction,
				});
				expect([...first, ...second].map((u) => u.id)).toEqual(
					all.map((u) => u.id),
				);
				expect(all).toHaveLength(3);
			}
		}
	});

	it("still lets Firestore sort and page when every document has the field", async () => {
		const { internalAdapter } = await seedUsers();
		limits.length = 0;
		const page = await internalAdapter.listUsers(2, 1, {
			field: "email",
			direction: "asc",
		});
		expect(page.map((u) => u.email)).toEqual([
			"b@example.com",
			"c@example.com",
		]);
		expect(limits).toEqual([2]);
	});
});

describe("findMany inside a transaction sorts the same way", () => {
	const db = initFirestore({ name: "test-sort-tx", projectId: "test" });
	const adapter = firestoreAdapter({
		firestore: db,
		collections: { ...COLLECTIONS, users: "sort_tx_users" },
	})({} as any) as any;

	afterEach(async () => {
		const snap = await db.collection("sort_tx_users").get();
		await Promise.all(snap.docs.map((d) => d.ref.delete()));
	});

	it("orders users without the field first ascending, and last descending", async () => {
		const ids: string[] = [];
		for (const [email, image] of [
			["a@example.com", "https://example.com/a.png"],
			["b@example.com", undefined],
			["c@example.com", "https://example.com/c.png"],
		]) {
			const user = await adapter.create({
				model: "user",
				data: { email, name: email, image, emailVerified: false },
			});
			ids.push(user.id);
		}
		const [a, b, c] = ids;
		const sorted = await adapter.transaction(async (tx: any) => ({
			asc: await tx.findMany({
				model: "user",
				sortBy: { field: "image", direction: "asc" },
			}),
			desc: await tx.findMany({
				model: "user",
				sortBy: { field: "image", direction: "desc" },
			}),
		}));
		expect(sorted.asc.map((u: any) => u.id)).toEqual([b, a, c]);
		expect(sorted.desc.map((u: any) => u.id)).toEqual([c, a, b]);
	});
});
