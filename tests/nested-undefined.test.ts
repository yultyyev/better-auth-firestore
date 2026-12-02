import { runInNewContext } from "node:vm";
import { betterAuth } from "better-auth";
import type { Firestore } from "firebase-admin/firestore";
import { firestoreAdapter } from "../src";
import { initFirestore } from "../src/firestore";

// The Admin SDK rejects `undefined` anywhere in a document ("Cannot use
// "undefined" as a Firestore value") unless the app set
// `ignoreUndefinedProperties`. A `json` field reaches the adapter as an
// object (`supportsJSON: true`), and code that builds one often leaves an
// optional property `undefined`. The adapter stores what Better Auth itself
// stores for an adapter without JSON support, `JSON.stringify`'s result:
// `undefined` properties dropped, `undefined` array elements as null.

const COLLECTIONS = {
	users: "nu_users",
	sessions: "nu_sessions",
	accounts: "nu_accounts",
	verificationTokens: "nu_verifications",
};

const at = new Date("2026-01-02T03:04:05.000Z");

/** A json value with `undefined` at every depth, and what it stores as. */
const prefs = () => ({
	theme: "dark",
	font: undefined,
	tags: ["a", undefined, { b: undefined, c: 1 }],
	nested: {
		x: undefined,
		y: Object.assign(Object.create(null), { z: undefined }),
	},
	at,
});
const STORED = {
	theme: "dark",
	tags: ["a", null, { c: 1 }],
	nested: { y: {} },
	at,
};

describe("`undefined` inside a json value", () => {
	const db: Firestore = initFirestore({
		name: "test-nested-undefined",
		projectId: "test-nested-undefined",
	});

	const auth = betterAuth({
		database: firestoreAdapter({ firestore: db, collections: COLLECTIONS }),
		emailAndPassword: { enabled: true },
		user: {
			additionalFields: {
				prefs: { type: "json", required: false },
				visits: { type: "number", required: false },
			},
		},
		secret: "test-secret-not-for-prod",
		baseURL: "http://localhost",
	});

	afterEach(async () => {
		for (const name of Object.values(COLLECTIONS))
			await db.recursiveDelete(db.collection(name));
	});

	const userData = (email: string) => ({
		email,
		name: email,
		emailVerified: false,
		createdAt: new Date(),
		updatedAt: new Date(),
	});

	/** The stored `prefs`, Timestamps read back as Dates. */
	const storedPrefs = async (id: string) => {
		const snap = await db.collection(COLLECTIONS.users).doc(id).get();
		const value = snap.get("prefs");
		return value && { ...value, at: value.at?.toDate?.() ?? value.at };
	};

	it("creates and updates a row whose json value holds `undefined`", async () => {
		const { adapter } = await auth.$context;
		const created = await adapter.create<{ id: string; prefs: unknown }>({
			model: "user",
			data: { ...userData("create@example.com"), prefs: prefs() },
		});
		expect(created.prefs).toEqual(STORED);
		expect(await storedPrefs(created.id)).toEqual(STORED);

		const byId = [{ field: "id", value: created.id }];
		await adapter.update({
			model: "user",
			where: byId,
			update: { prefs: { ...prefs(), theme: "light" } },
		});
		expect(await storedPrefs(created.id)).toEqual({
			...STORED,
			theme: "light",
		});
		await expect(
			adapter.updateMany({
				model: "user",
				where: byId,
				update: { prefs: { ...prefs(), theme: "blue" } },
			}),
		).resolves.toBe(1);
		expect(await storedPrefs(created.id)).toEqual({
			...STORED,
			theme: "blue",
		});
	});

	it("does the same inside a transaction", async () => {
		const { adapter } = await auth.$context;
		const result = await adapter.transaction(async (tx) => {
			const created = await tx.create<{ id: string; prefs: unknown }>({
				model: "user",
				data: { ...userData("tx@example.com"), prefs: prefs() },
			});
			const updated = await tx.update<{ prefs: unknown }>({
				model: "user",
				where: [{ field: "id", value: created.id }],
				update: { prefs: { ...prefs(), theme: "light" } },
			});
			return { created, updated };
		});
		expect(result.updated?.prefs).toEqual({ ...STORED, theme: "light" });
		expect(await storedPrefs(result.created.id)).toEqual({
			...STORED,
			theme: "light",
		});
	});

	it("sets a json value holding `undefined` next to an increment", async () => {
		const { adapter } = await auth.$context;
		// Required in 1.7; 1.6's adapter doesn't have it.
		const native = adapter as unknown as {
			incrementOne?: (args: object) => Promise<{ prefs: unknown } | null>;
		};
		if (!native.incrementOne) return;
		const created = await adapter.create<{ id: string }>({
			model: "user",
			data: { ...userData("inc@example.com"), visits: 0 },
		});
		const row = await native.incrementOne({
			model: "user",
			where: [{ field: "id", value: created.id }],
			increment: { visits: 1 },
			set: { prefs: prefs() },
		});
		expect(row?.prefs).toEqual(STORED);
		expect(await storedPrefs(created.id)).toEqual(STORED);
	});

	it("treats array holes, `__proto__` keys and other realms the way Firestore does", async () => {
		const { adapter } = await auth.$context;
		const sparse = [1, , 3]; // a hole, not an `undefined`
		const parsed = JSON.parse('{"__proto__": {"inherited": true}, "a": 1}');
		parsed.dropped = undefined;
		const foreign = runInNewContext("({ kept: 1, dropped: undefined })");
		// Read by index, as JSON.stringify and the SDK do, not by iterator.
		const indexed = Object.assign([1, 2], {
			*[Symbol.iterator]() {
				yield 9;
			},
		});
		const row = await adapter.transaction((tx) =>
			tx.create<{ id: string; prefs: Record<string, any> }>({
				model: "user",
				data: {
					...userData("edge@example.com"),
					prefs: { sparse, parsed, foreign, indexed },
				},
			}),
		);
		expect(row.prefs.sparse).toEqual([1, null, 3]);
		// Firestore never stores an own `__proto__` key; nor does the row.
		expect(Object.getPrototypeOf(row.prefs.parsed)).toBe(Object.prototype);
		expect(Object.keys(row.prefs.parsed)).toEqual(["a"]);
		expect(row.prefs.parsed.inherited).toBeUndefined();
		expect({ ...row.prefs.foreign }).toEqual({ kept: 1 });
		const stored = (
			await db.collection(COLLECTIONS.users).doc(row.id).get()
		).get("prefs");
		expect(stored.sparse).toEqual([1, null, 3]);
		expect({ ...stored.foreign }).toEqual({ kept: 1 });
		expect(Object.keys(stored.parsed)).toEqual(["a"]);
		expect(stored.indexed).toEqual([1, 2]);
	});

	it("leaves a cycle to Firestore's own validation", async () => {
		const { adapter } = await auth.$context;
		const cyclic: Record<string, unknown> = { a: 1, b: undefined };
		cyclic.self = cyclic;
		await expect(
			adapter.create({
				model: "user",
				data: { ...userData("cycle@example.com"), prefs: cyclic },
			}),
		).rejects.toThrow(/is not a valid Firestore document/);

		// Branches back to the same ancestor are not copied 3^20 times.
		const branching: Record<string, unknown> = {};
		branching.a = branching;
		branching.b = branching;
		branching.c = branching;
		await expect(
			adapter.create({
				model: "user",
				data: { ...userData("branch@example.com"), prefs: branching },
			}),
		).rejects.toThrow(/is not a valid Firestore document/);
	});

	it("refuses an array longer than a document can hold", async () => {
		const { adapter } = await auth.$context;
		const huge: unknown[] = [1];
		huge.length = 2_000_000;
		await expect(
			adapter.create({
				model: "user",
				data: { ...userData("huge@example.com"), prefs: { huge } },
			}),
		).rejects.toThrow(/can't fit in a Firestore document/);

		// The limit is per write: three references to one 600,000-slot array.
		const shared: unknown[] = [1];
		shared.length = 600_000;
		await expect(
			adapter.create({
				model: "user",
				data: {
					...userData("shared@example.com"),
					prefs: { a: shared, b: shared, c: shared },
				},
			}),
		).rejects.toThrow(/can't fit in a Firestore document/);

		// Dropped properties cost nothing: 1,024 references to a map whose
		// 1,024 properties are all undefined store 1,024 empty maps.
		const empty = Object.fromEntries(
			Array.from({ length: 1024 }, (_, i) => [`p${i}`, undefined]),
		);
		const stored = await adapter.create<{ id: string; prefs: unknown[] }>({
			model: "user",
			data: {
				...userData("empty@example.com"),
				prefs: Array.from({ length: 1024 }, () => empty),
			},
		});
		expect(stored.prefs).toHaveLength(1024);
		expect(stored.prefs[0]).toEqual({});

		// ...and a shared map is read once, not once per reference.
		let reads = 0;
		const counted = Object.defineProperty({}, "optional", {
			enumerable: true,
			get: () => {
				reads++;
				return undefined;
			},
		});
		await adapter.create({
			model: "user",
			data: {
				...userData("shared-map@example.com"),
				prefs: { refs: Array.from({ length: 1_000 }, () => counted) },
			},
		});
		expect(reads).toBe(1);

		// So is a shared subtree, copied once per reference: 2^20 leaves.
		let tree: Record<string, unknown> = { leaf: 1 };
		for (let i = 0; i < 20; i++) tree = { l: tree, r: tree };
		await expect(
			adapter.create({
				model: "user",
				data: { ...userData("tree@example.com"), prefs: tree },
			}),
		).rejects.toThrow(/can't fit in a Firestore document/);
	});

	it("leaves values that aren't maps to the SDK", async () => {
		const { adapter } = await auth.$context;
		const args = (function (..._: unknown[]) {
			return arguments;
		})(1, undefined);
		await expect(
			adapter.create({
				model: "user",
				data: { ...userData("args@example.com"), prefs: { args } },
			}),
		).rejects.toThrow(/is not a valid Firestore document/);
	});

	it("finds a staged row by the json array it was written with", async () => {
		const { adapter } = await auth.$context;
		const tags = [1, Number.NaN];
		const found = await adapter.transaction(async (tx) => {
			const created = await tx.create<{ id: string }>({
				model: "user",
				data: { ...userData("array@example.com"), prefs: tags },
			});
			const row = await tx.findOne<{ id: string }>({
				model: "user",
				where: [{ field: "prefs", value: tags }],
			});
			return { created, row };
		});
		expect(found.row?.id).toBe(found.created.id);
	});

	it("lets a server-side updateUser call store such a value", async () => {
		const res = await auth.api.signUpEmail({
			body: {
				email: "route@example.com",
				password: "password-123456",
				name: "Route",
			},
			returnHeaders: true,
		});
		const cookie = res.headers.get("set-cookie")?.split(";")[0] ?? "";
		await auth.api.updateUser({
			body: { prefs: prefs() } as Record<string, unknown>,
			headers: new Headers({ cookie }),
		});
		expect(await storedPrefs(res.response.user.id)).toEqual(STORED);
	});
});
