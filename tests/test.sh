#!/usr/bin/env bash

CONTAINER_NAME=better-auth-firestore-test

# Start Docker
docker run -d --rm \
  --name ${CONTAINER_NAME} \
  -p 8080:8080 \
  -v "$(pwd)/tests/firestore.rules":/firestore.rules \
  gcr.io/google.com/cloudsdktool/google-cloud-cli:emulators gcloud beta emulators firestore start \
  --host-port=0.0.0.0:8080 \
  --rules=/firestore.rules

echo "Waiting for the emulator on localhost:8080..."
# Node's fetch rather than curl, since Node is already required. NO_PROXY keeps
# the probe off any proxy (NODE_USE_ENV_PROXY), as the Firestore client is.
deadline=$((SECONDS + 60))
until NO_PROXY=localhost no_proxy=localhost node -e 'fetch("http://localhost:8080", { signal: AbortSignal.timeout(2000) }).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))'; do
  if [ "$SECONDS" -ge "$deadline" ]; then
    echo "error: the Firestore emulator did not answer on localhost:8080 within 60s" >&2
    docker stop ${CONTAINER_NAME}
    exit 1
  fi
  sleep 1
done

export FIRESTORE_EMULATOR_HOST=localhost:8080

# Always stop container, but exit with 1 when tests are failing
if pnpm exec vitest run -c vitest.config.ts; then
  docker stop ${CONTAINER_NAME}
else
  docker stop ${CONTAINER_NAME} && exit 1
fi
