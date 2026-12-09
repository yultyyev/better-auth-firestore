import { betterAuth } from "better-auth";
import type { Firestore } from "firebase-admin/firestore";
import { firestoreAdapter } from "../src";
import { initFirestore } from "../src/firestore";

// Firestore indexes only the first 1,500 bytes of a string
// (https://firebase.google.com/docs/firestore/quotas#indexes). The emulator
// rejects a query value of 1,500 UTF-8 bytes or more ("is too large to be
// used in a query"), and production may return inconsistent results for
// one. Documents can still store such values, and better-auth looks rows up
// by values a caller sends (an email, a token). The adapter narrows such a
// lookup by a prefix of the value and compares the whole value in memory.

const COLLECTIONS = {
	users: "lv_users",
	sessions: "lv_sessions",
	accounts: "lv_accounts",
	verificationTokens: "lv_verifications",
};

const bytes = (s: string) => Buffer.byteLength(s, "utf8");

// Two values that share their first 1,600 bytes: Firestore's index can't
// tell them apart.
const LONG = `${"a".repeat(1600)}@example.com`;
const TWIN = `${"a".repeat(1600)}@example.org`;

/**
 * Wraps a Firestore instance so every `where()` the adapter sends is
 * recorded as `field op`, and every `limit()` as `limit n`.
 */
function recordingFirestore(db: Firestore, filters: string[]): Firestore {
	const wrapQuery = (q: any): any =>
		new Proxy(q, {
			get(target, prop) {
				const value = Reflect.get(target, prop, target);
				if (typeof value !== "function") return value;
				return (...args: any[]) => {
					if (prop === "where") filters.push(`${String(args[0])} ${args[1]}`);
					if (prop === "limit") filters.push(`limit ${args[0]}`);
					const out = value.apply(target, args);
					return out && typeof out === "object" && "where" in out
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

describe("values too long for a Firestore query", () => {
	const db: Firestore = initFirestore({
		name: "test-long-values",
		projectId: "test-long-values",
	});
	const auth = betterAuth({
		database: firestoreAdapter({ firestore: db, collections: COLLECTIONS }),
		emailAndPassword: { enabled: true },
		secret: "test-secret-not-for-prod",
		baseURL: "http://localhost",
	});

	const userData = (email: string, name = email.slice(-20)) => ({
		email,
		name,
		emailVerified: false,
		createdAt: new Date(),
		updatedAt: new Date(),
	});

	afterEach(async () => {
		for (const name of Object.values(COLLECTIONS))
			await db.recursiveDelete(db.collection(name));
	});

	const byEmail = (email: string) => [{ field: "email", value: email }];

	/** Creates the long value's row, its twin and a short one. */
	const seed = async () => {
		const { adapter } = await auth.$context;
		const create = (email: string, name: string) =>
			adapter.create<{ id: string }>({
				model: "user",
				data: userData(email, name),
			});
		return {
			adapter,
			real: await create(LONG, "real"),
			twin: await create(TWIN, "twin"),
			short: await create("short@example.com", "short"),
		};
	};

	const nameOf = async (id: string) =>
		(await db.collection(COLLECTIONS.users).doc(id).get()).get("name");

	it("finds a long value exactly in every read and write", async () => {
		const { adapter, real, twin, short } = await seed();

		await expect(
			adapter.findOne({ model: "user", where: byEmail(LONG) }),
		).resolves.toMatchObject({ id: real.id, email: LONG });
		const listed = await adapter.findMany<{ id: string }>({
			model: "user",
			where: [
				{ field: "email", operator: "in", value: [LONG, "short@example.com"] },
			],
		});
		expect(listed.map((r) => r.id).sort()).toEqual([real.id, short.id].sort());
		await expect(
			adapter.count({ model: "user", where: byEmail(LONG) }),
		).resolves.toBe(1);
		await expect(
			adapter.update({
				model: "user",
				where: byEmail(LONG),
				update: { name: "updated" },
			}),
		).resolves.toMatchObject({ id: real.id, name: "updated" });
		await expect(
			adapter.updateMany({
				model: "user",
				where: byEmail(LONG),
				update: { name: "updated twice" },
			}),
		).resolves.toBe(1);
		expect(await nameOf(real.id)).toBe("updated twice");
		expect(await nameOf(twin.id)).toBe("twin");

		// Required in 1.7; 1.6's adapter doesn't have it.
		const native = adapter as unknown as {
			consumeOne?: (args: object) => Promise<{ id: string } | null>;
		};
		if (native.consumeOne) {
			await expect(
				native.consumeOne({ model: "user", where: byEmail(LONG) }),
			).resolves.toMatchObject({ id: real.id });
		} else {
			await adapter.delete({ model: "user", where: byEmail(LONG) });
		}
		await expect(
			adapter.deleteMany({ model: "user", where: byEmail(LONG) }),
		).resolves.toBe(0);
		expect(await nameOf(twin.id)).toBe("twin");
		await expect(
			adapter.findOne({ model: "user", where: byEmail(TWIN) }),
		).resolves.toMatchObject({ id: twin.id });
	});

	it("finds a long value exactly inside a transaction", async () => {
		const { adapter, real, twin } = await seed();
		const result = await adapter.transaction(async (tx) => ({
			found: await tx.findOne<{ id: string }>({
				model: "user",
				where: byEmail(LONG),
			}),
			updated: await tx.update<{ id: string }>({
				model: "user",
				where: byEmail(LONG),
				update: { name: "updated" },
			}),
			count: await tx.count({ model: "user", where: byEmail(LONG) }),
		}));
		expect(result).toEqual({
			found: expect.objectContaining({ id: real.id }),
			updated: expect.objectContaining({ id: real.id }),
			count: 1,
		});
		expect(await nameOf(real.id)).toBe("updated");
		expect(await nameOf(twin.id)).toBe("twin");
	});

	it("sees a long value a transaction staged, through a split `in` list", async () => {
		const { adapter, short } = await seed();
		const staged = `${"c".repeat(1600)}@example.com`;
		const found = await adapter.transaction(async (tx) => {
			await tx.update({
				model: "user",
				where: [{ field: "id", value: short.id }],
				update: { email: staged },
			});
			return tx.findMany<{ id: string }>({
				model: "user",
				where: [
					{
						field: "email",
						operator: "in",
						value: ["short@example.com", staged],
					},
				],
			});
		});
		expect(found.map((r) => r.id)).toEqual([short.id]);
	});

	it("matches a long `starts_with` prefix", async () => {
		const { adapter, real, twin } = await seed();
		// The adapter's `starts_with` upper bound, the prefix's successor, can
		// be a byte longer than the prefix.
		for (const prefix of [
			"a".repeat(1497),
			"a".repeat(1498),
			"a".repeat(1600),
		]) {
			const rows = await adapter.findMany<{ id: string }>({
				model: "user",
				where: [{ field: "email", operator: "starts_with", value: prefix }],
			});
			expect(rows.map((r) => r.id).sort()).toEqual([real.id, twin.id].sort());
		}
	});

	it("reads a long range bound by its prefix, in Firestore's string order", async () => {
		const { adapter } = await auth.$context;
		const create = (name: string) =>
			adapter.create<{ id: string }>({
				model: "user",
				data: userData(`${name.codePointAt(0)}@example.com`, name),
			});
		// UTF-8 orders 😀 after U+E000; JavaScript's `<` (UTF-16) before it.
		const emoji = await create("😀");
		const privateUse = await create("");
		const bound = "".repeat(500);
		expect(bytes(bound)).toBe(1500);
		const names = async (operator: "gt" | "lt") =>
			(
				await adapter.findMany<{ id: string }>({
					model: "user",
					where: [{ field: "name", operator, value: bound }],
				})
			).map((r) => r.id);
		expect(await names("gt")).toEqual([emoji.id]);
		expect(await names("lt")).toEqual([privateUse.id]);

		const filters: string[] = [];
		const recorder = firestoreAdapter({
			firestore: recordingFirestore(db, filters),
			collections: COLLECTIONS,
		})({} as any) as any;
		for (const operator of ["gte", "lte"]) {
			await recorder.findMany({
				model: "user",
				where: [{ field: "name", operator, value: bound }],
			});
		}
		expect(filters.filter((f) => !f.startsWith("limit "))).toEqual([
			"name >=",
			"name <",
		]);
	});

	it("bounds a lone surrogate the way Firestore stores it, as U+FFFD", async () => {
		const { adapter } = await auth.$context;
		const p = "a".repeat(1495);
		const stored = await adapter.create<{ id: string }>({
			model: "user",
			data: userData("fffd@example.com", `${p}\uFFFD`),
		});
		const rows = await adapter.findMany<{ id: string }>({
			model: "user",
			where: [{ field: "name", operator: "lt", value: `${p}\uD800zz` }],
		});
		expect(rows.map((r) => r.id)).toEqual([stored.id]);

		// The value it was written with finds it again.
		const written = `${"b".repeat(1600)}\uD800`;
		const row = await adapter.create<{ id: string }>({
			model: "user",
			data: userData(written, "written"),
		});
		await expect(
			adapter.findOne({ model: "user", where: byEmail(written) }),
		).resolves.toMatchObject({ id: row.id });
	});

	it("compares document ids as they are, even with a lone surrogate", async () => {
		const { adapter } = await auth.$context;
		const found = await adapter.transaction(async (tx) => {
			await tx.create({
				model: "user",
				data: { id: "a\uFFFDb", ...userData("staged@example.com") },
				forceAllowId: true,
			});
			const byId = (id: string) =>
				tx.findOne<{ id: string }>({
					model: "user",
					where: [{ field: "id", value: id }],
				});
			return { valid: await byId("a\uFFFDb"), lone: await byId("a\uD800b") };
		});
		expect(found).toEqual({
			valid: expect.objectContaining({ id: "a\uFFFDb" }),
			lone: null,
		});
	});

	it.each([
		{ label: "1,499 bytes", value: "a".repeat(1499) },
		{ label: "1,500 bytes", value: "a".repeat(1500) },
		{ label: "two-byte characters", value: "é".repeat(800) },
		{ label: "an emoji across the cut", value: `${"a".repeat(1497)}😀x` },
		{ label: "the highest code point", value: "\u{10FFFF}".repeat(400) },
	])("looks up a value of $label exactly", async ({ value }) => {
		const { adapter } = await auth.$context;
		const twinValue = `${value}!`;
		const real = await adapter.create<{ id: string }>({
			model: "user",
			data: userData(value, "real"),
		});
		await adapter.create({ model: "user", data: userData(twinValue, "twin") });
		const rows = await adapter.findMany<{ id: string }>({
			model: "user",
			where: byEmail(value),
		});
		expect(rows.map((r) => r.id)).toEqual([real.id]);
	});

	it("sends a lone long value as a range on one field, never as a filter Firestore rejects", async () => {
		await seed();
		const filters: string[] = [];
		const recorder = firestoreAdapter({
			firestore: recordingFirestore(db, filters),
			collections: COLLECTIONS,
		})({} as any) as any;
		const sent = async (where: object[]) => {
			filters.length = 0;
			await recorder.findMany({ model: "user", where });
			return filters.filter((f) => !f.startsWith("limit "));
		};

		expect(bytes("a".repeat(1499))).toBe(1499);
		expect(await sent(byEmail("a".repeat(1499)))).toEqual(["email =="]);
		expect(await sent(byEmail(LONG))).toEqual(["email >=", "email <"]);
		// Another equality narrows the read; the long value is checked in memory.
		expect(
			await sent([
				{ field: "email", value: LONG },
				{ field: "name", value: "real" },
			]),
		).toEqual(["name =="]);
		// A range next to it would need a composite index.
		expect(
			await sent([
				{ field: "email", value: LONG },
				{ field: "createdAt", operator: "lte", value: new Date() },
			]),
		).toEqual(["email >=", "email <"]);
		// The short values of an `in` list are read together, the long ones by
		// the prefix they share: once for a value and its twin.
		expect(
			await sent([
				{
					field: "email",
					operator: "in",
					value: ["short@example.com", LONG],
				},
			]),
		).toEqual(["email in", "email >=", "email <"]);
		expect(
			await sent([{ field: "email", operator: "in", value: [LONG, TWIN] }]),
		).toEqual(["email >=", "email <"]);
		// With another equality, the list is checked in memory on what it reads.
		expect(
			await sent([
				{ field: "name", value: "real" },
				{ field: "email", operator: "in", value: [LONG, "short@example.com"] },
			]),
		).toEqual(["name =="]);
		// A long equality drives the read; the list isn't split around it.
		expect(
			await sent([
				{ field: "email", value: LONG },
				{
					field: "name",
					operator: "in",
					value: ["x".repeat(1600), "y".repeat(1600)],
				},
			]),
		).toEqual(["email >=", "email <"]);
		// A one-row lookup stops at the first part of a split list that finds one.
		filters.length = 0;
		await recorder.findOne({
			model: "user",
			where: [
				{
					field: "email",
					operator: "in",
					value: ["short@example.com", LONG],
				},
			],
		});
		expect(filters).toEqual(["email in", "limit 1"]);
		// Nor can a list with a null, which also matches a missing field.
		expect(
			await sent([{ field: "email", operator: "in", value: [null, LONG] }]),
		).toEqual([]);
		// A case-insensitive list can't be sent at all; it is read once.
		expect(
			await sent([
				{
					field: "email",
					operator: "in",
					value: [LONG, TWIN],
					mode: "insensitive",
				},
			]),
		).toEqual([]);
	});

	it("reads each row once for an `in` list of long values", async () => {
		const { adapter, real, twin, short } = await seed();
		const rows = await adapter.findMany<{ id: string }>({
			model: "user",
			where: [
				{
					field: "email",
					operator: "in",
					value: [LONG, TWIN, "short@example.com", LONG.toUpperCase()],
				},
			],
		});
		expect(rows.map((r) => r.id).sort()).toEqual(
			[real.id, twin.id, short.id].sort(),
		);
		await expect(
			adapter.count({
				model: "user",
				where: [
					{
						field: "email",
						operator: "in",
						value: [LONG.toUpperCase()],
						mode: "insensitive",
					},
				],
			}),
		).resolves.toBe(1);
	});

	it("signs up and signs in with a long email", async () => {
		const email = `${"b".repeat(1600)}@example.com`;
		await auth.api.signUpEmail({
			body: { email, password: "password-123456", name: "Long" },
		});
		await expect(
			auth.api.signInEmail({ body: { email, password: "password-123456" } }),
		).resolves.toMatchObject({ user: { email } });
		await expect(
			auth.api.signInEmail({
				body: {
					email: `${"b".repeat(1600)}@example.org`,
					password: "password-123456",
				},
			}),
		).rejects.toMatchObject({ status: "UNAUTHORIZED" });
	});
});
