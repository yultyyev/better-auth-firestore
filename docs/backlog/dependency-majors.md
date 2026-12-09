# Dependency majors not yet taken

Versions below are as of 2026-12-09. Dependabot (`.github/dependabot.yml`) took the rest: `semantic-release` 26 (#80), `@semantic-release/changelog` 7 (#81), `firebase-admin` 14 (#84), `vitest` 5 (#85), and the example's `@types/node` 26 (#82) and `firebase-admin` 14 (#86).

## Library (`package.json`)

- `typescript` (dev) 5.9.3 → 7.0.2: kept on purpose. The devDependency stays on the oldest major the `^5.0.0 || ^6.0.0 || ^7.0.0` peer range admits, Dependabot ignores its majors, and CI's `types` job typechecks and builds under 5, 6 and 7.

## Example (`examples/nextjs/package.json`)

- `eslint` 9.39.5 → 10.16.0
- `typescript` 6.0.3 → 7.0.2: `eslint-config-next` declares `typescript: >=4.8.4 <6.1.0`, so it waits for Next.js.
