# Decisions

## TypeScript 7 with a pinned Hey API generator

The frontend typechecks with Bun 1.5's `bun check`, which is a TypeScript 7.1-era checker and does not need the `typescript` package. `@hey-api/openapi-ts@0.99.0` still imports the TypeScript 6 compiler API (`ts.SyntaxKind`), and TypeScript 7.1.2 does not export that API, so a plain bump of `typescript` breaks `make gen`.

We pin `@hey-api/openapi-ts` to `0.0.0-next-20260930190945` (the current `next` snapshot, which generates without depending on `typescript`) and pin `typescript` to `7.1.2` for editor language-service use. `latest` on npm is still `0.99.0`, so the generator must stay on that exact nightly until a stable release drops the TypeScript 6 compiler API. Do not switch the Makefile to `tsc`; `bun check` remains the typechecker.

Considered and rejected: keep `openapi-ts@0.99.0` and alias `typescript` to `@typescript/typescript6`. That keeps generation working and leaves the project on the TypeScript 6 package.
