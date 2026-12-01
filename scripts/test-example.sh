#!/usr/bin/env bash
#
# Example integration test: runs one example app against the Firestore
# emulator with this repo's packed build, then signs a user up, in and out
# over HTTP (scripts/test-example.mjs holds the assertions).
#
#   pnpm build && pnpm test:example <folder under examples/>
#
# An example folder must: build with `pnpm build`, serve with `pnpm start` on
# $PORT, mount Better Auth at /api/auth, guard /protected with the session
# (redirect when signed out), and read BETTER_AUTH_URL, BETTER_AUTH_SECRET,
# FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY.
#
# An example with a firebase.json is a Cloud Functions project instead:
# `pnpm start` runs `firebase emulators:start`, Hosting serves the site and
# rewrites /api/** and /protected to the function, and the function reads
# BETTER_AUTH_SECRET as a Functions secret and its Firestore credentials from
# the environment. In the copy, the runner moves Hosting to $PORT, keeps the
# other emulators off their default ports, and drops the Firestore emulator
# in favor of its own.
#
# Starts its own emulator container unless FIRESTORE_EMULATOR_HOST is set.
# EXAMPLE_PORT (default 3100) and EXAMPLE_EMULATOR_PORT (default 8085) pick
# the ports.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
EXAMPLE="${1:-}"
EXAMPLE_DIR="$REPO_ROOT/examples/$EXAMPLE"
if [[ -z "$EXAMPLE" || ! -f "$EXAMPLE_DIR/package.json" ]]; then
	echo "usage: $0 <example>  (one of: $(cd "$REPO_ROOT/examples" && ls -d */ | tr -d / | tr '\n' ' '))" >&2
	exit 2
fi
if [[ ! -f "$REPO_ROOT/dist/index.js" ]]; then
	echo "error: dist/ is missing. Run \`pnpm build\` first." >&2
	exit 1
fi

PORT="${EXAMPLE_PORT:-3100}"
EMULATOR_PORT="${EXAMPLE_EMULATOR_PORT:-8085}"
CONTAINER="better-auth-firestore-example-$EXAMPLE"
# Outside the repo on purpose: inside it, pnpm and Next.js would treat the
# copy as part of this project's workspace.
WORK="$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/example-test.XXXXXX")"
SERVER_PID=""
STARTED_CONTAINER=""

cleanup() {
	local status=$?
	if [[ -n "$SERVER_PID" ]]; then
		# `pnpm start` forks the server; stop the whole process group.
		kill -- "-$SERVER_PID" 2>/dev/null || kill "$SERVER_PID" 2>/dev/null || true
	fi
	if [[ -n "$STARTED_CONTAINER" ]]; then
		docker stop "$CONTAINER" >/dev/null 2>&1 || true
	fi
	if [[ $status -ne 0 && -f "$WORK/server.log" ]]; then
		echo "---- last 60 lines of the example's server log ----" >&2
		tail -60 "$WORK/server.log" >&2
	fi
	rm -rf "$WORK"
	exit "$status"
}
trap cleanup EXIT

wait_for() {
	local what="$1" url="$2"
	for _ in $(seq 1 60); do
		if curl -sf -o /dev/null --max-time 5 "$url"; then return 0; fi
		sleep 1
	done
	echo "error: $what did not answer at $url within 60s" >&2
	return 1
}

echo "==> packing better-auth-firestore"
(cd "$REPO_ROOT" && npm pack --silent --pack-destination "$WORK" >/dev/null)
TARBALL="$(find "$WORK" -maxdepth 1 -name '*.tgz' -print -quit)"
PACKED_VERSION="$(node -p 'require(process.argv[1]).version' "$REPO_ROOT/package.json")"

echo "==> copying examples/$EXAMPLE and installing the packed build"
mkdir -p "$WORK/app"
(cd "$EXAMPLE_DIR" && git ls-files -z --cached --others --exclude-standard | tar --null -T - -cf - | tar -xf - -C "$WORK/app")
cd "$WORK/app"
# Outside the repo, pnpm no longer sees the root's packageManager pin; keep
# the same pnpm (a newer major ignores the example's pnpm.overrides).
npm pkg set "packageManager=$(node -p 'require(process.argv[1]).packageManager' "$REPO_ROOT/package.json")"
npm pkg set "dependencies.better-auth-firestore=file:$TARBALL"
pnpm install --no-frozen-lockfile --reporter=silent
INSTALLED_VERSION="$(node -p 'require("./node_modules/better-auth-firestore/package.json").version')"
BETTER_AUTH_VERSION="$(node -p 'require("./node_modules/better-auth/package.json").version')"
echo "    better-auth-firestore $INSTALLED_VERSION, better-auth $BETTER_AUTH_VERSION"
if [[ "$INSTALLED_VERSION" != "$PACKED_VERSION" ]]; then
	echo "error: the example resolved better-auth-firestore $INSTALLED_VERSION, not the packed $PACKED_VERSION" >&2
	exit 1
fi

if [[ -z "${FIRESTORE_EMULATOR_HOST:-}" ]]; then
	echo "==> starting the Firestore emulator on port $EMULATOR_PORT"
	docker run -d --rm --name "$CONTAINER" -p "127.0.0.1:$EMULATOR_PORT:8080" \
		gcr.io/google.com/cloudsdktool/google-cloud-cli:emulators \
		gcloud beta emulators firestore start --host-port=0.0.0.0:8080 >/dev/null
	STARTED_CONTAINER=1
	export FIRESTORE_EMULATOR_HOST="127.0.0.1:$EMULATOR_PORT"
fi
wait_for "the Firestore emulator" "http://$FIRESTORE_EMULATOR_HOST"

# The Admin SDK parses the service-account key at startup even when it talks
# to the emulator, so generate a throwaway one.
export FIREBASE_PROJECT_ID="demo-example-$EXAMPLE"
export FIREBASE_CLIENT_EMAIL="example-test@$FIREBASE_PROJECT_ID.iam.gserviceaccount.com"
FIREBASE_PRIVATE_KEY="$(node -e 'process.stdout.write(require("node:crypto").generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }))')"
export FIREBASE_PRIVATE_KEY
BETTER_AUTH_SECRET="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64"))')"
export BETTER_AUTH_SECRET
export BETTER_AUTH_URL="http://localhost:$PORT"
# A frontend on another origin, for examples that serve one (bearer tokens).
export BETTER_AUTH_TRUSTED_ORIGINS="http://frontend.localhost:5173"
export NEXT_PUBLIC_BETTER_AUTH_URL="$BETTER_AUTH_URL"
export PORT

if [[ -f firebase.json ]]; then
	echo "==> configuring the Functions and Hosting emulators"
	node - <<'EOF'
const fs = require("node:fs");
const port = Number(process.env.PORT);
const config = JSON.parse(fs.readFileSync("firebase.json", "utf8"));
// FIRESTORE_EMULATOR_HOST reaches the function through the environment, so
// the CLI starts no Firestore emulator of its own (and needs no Java).
const { firestore, ...emulators } = config.emulators ?? {};
config.emulators = {
	...emulators,
	hosting: { ...emulators.hosting, port },
	functions: { ...emulators.functions, port: port + 1 },
	hub: { port: port + 2 },
	logging: { port: port + 3 },
	ui: { enabled: false },
};
fs.writeFileSync("firebase.json", JSON.stringify(config, null, 2));
fs.writeFileSync(".firebaserc", JSON.stringify({ projects: { default: process.env.FIREBASE_PROJECT_ID } }));
// The Functions emulator reads secrets from .secret.local.
fs.writeFileSync(".secret.local", `BETTER_AUTH_SECRET=${process.env.BETTER_AUTH_SECRET}\n`);
EOF
	# Firebase Hosting forwards only this cookie to a function; the assertions
	# send nothing else, as production would.
	export EXAMPLE_SESSION_COOKIE="__session"
fi

echo "==> building examples/$EXAMPLE"
pnpm build >"$WORK/build.log" 2>&1 || { tail -60 "$WORK/build.log" >&2; exit 1; }

echo "==> starting examples/$EXAMPLE on port $PORT"
# Something already answering there would receive every assertion instead.
if curl -s -o /dev/null --max-time 5 "$BETTER_AUTH_URL"; then
	echo "error: port $PORT is already in use; set EXAMPLE_PORT" >&2
	exit 1
fi
set -m
pnpm start >"$WORK/server.log" 2>&1 &
SERVER_PID=$!
set +m
wait_for "examples/$EXAMPLE" "$BETTER_AUTH_URL/api/auth/ok"
kill -0 "$SERVER_PID" 2>/dev/null || { echo "error: examples/$EXAMPLE exited after starting" >&2; exit 1; }

echo "==> running the assertions"
node "$REPO_ROOT/scripts/test-example.mjs"
