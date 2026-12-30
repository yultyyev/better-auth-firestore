import { generateKeyPairSync } from "node:crypto";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { cert, deleteApp, initializeApp } from "firebase-admin/app";
import { type Firestore, getFirestore } from "firebase-admin/firestore";
import { firestoreAdapter } from "../src";

// With `preferRest: true`, a create over an existing document comes back as
// HTTP 409. google-gax before 6.5.0 reported that as ABORTED or as a bare
// 409, which the SDK retried for minutes or the adapter didn't recognize.
// These tests fail if a dependency brings either back.

const COLLECTION = "rest_verifications";

describe("duplicate creates over REST (preferRest)", () => {
	// The emulator gives only the token `owner` admin access, and the Admin SDK
	// sends a signed service account token over REST, so a proxy swaps it. It
	// also counts the commits, to catch a duplicate being sent again.
	const emulator = new URL(
		`http://${process.env.FIRESTORE_EMULATOR_HOST ?? "localhost:8080"}`,
	);
	let commits = 0;
	const proxy = createServer((req, res) => {
		if (req.url?.includes(":commit")) commits++;
		const upstream = request(
			{
				hostname: emulator.hostname,
				port: emulator.port,
				path: req.url,
				method: req.method,
				headers: { ...req.headers, authorization: "Bearer owner" },
			},
			(reply) => {
				res.writeHead(reply.statusCode ?? 502, reply.headers);
				reply.pipe(res);
			},
		);
		upstream.on("error", () => res.writeHead(502).end());
		req.pipe(upstream);
	});

	const app = initializeApp(
		{
			projectId: "test",
			credential: cert({
				projectId: "test",
				clientEmail: "test@test.iam.gserviceaccount.com",
				privateKey: generateKeyPairSync("rsa", { modulusLength: 2048 })
					.privateKey.export({ type: "pkcs8", format: "pem" })
					.toString(),
			}),
		},
		"test-rest-duplicate-create",
	);
	let db: Firestore;
	let adapter: ReturnType<ReturnType<typeof firestoreAdapter>>;

	beforeAll(async () => {
		await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
		// The client reads the emulator's address when it is constructed.
		vi.stubEnv(
			"FIRESTORE_EMULATOR_HOST",
			`127.0.0.1:${(proxy.address() as AddressInfo).port}`,
		);
		db = getFirestore(app);
		db.settings({ preferRest: true });
		vi.unstubAllEnvs();
		adapter = firestoreAdapter({
			firestore: db,
			collections: { verificationTokens: COLLECTION },
			migrationChecks: false,
		})({});
	});

	beforeEach(async () => {
		await db.collection(COLLECTION).doc("fixed-id").delete();
		await adapter.create(verification("first"));
		commits = 0;
	});

	afterAll(async () => {
		await db.collection(COLLECTION).doc("fixed-id").delete();
		await deleteApp(app);
		proxy.closeAllConnections();
		await new Promise((resolve) => proxy.close(resolve));
	});

	const verification = (value: string) => ({
		model: "verification",
		data: {
			id: "fixed-id",
			identifier: "fixed-identifier",
			value,
			expiresAt: new Date(Date.now() + 60_000),
			createdAt: new Date(),
			updatedAt: new Date(),
		},
		forceAllowId: true,
	});

	async function expectFirstRowKept() {
		const doc = await db.collection(COLLECTION).doc("fixed-id").get();
		expect(doc.data()?.value).toBe("first");
	}

	it("a plain create fails as a unique violation, sent once", async () => {
		await expect(adapter.create(verification("second"))).rejects.toThrow(
			/^Duplicate key: /,
		);
		expect(commits).toBe(1);
		await expectFirstRowKept();
	});

	it("so does a create inside a transaction", async () => {
		await expect(
			adapter.transaction((tx) => tx.create(verification("second"))),
		).rejects.toThrow(/^Duplicate key: /);
		expect(commits).toBe(1);
		await expectFirstRowKept();
	});
});
