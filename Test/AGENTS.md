# Test/ — Test Suites (Agent Instructions)

<subsystem_role>
Global rules live in [../AGENTS.md](../AGENTS.md). This file only adds `Test/` specifics — read the root first.

**Role** — the project's whole test surface. No Jest/Mocha — a small hand-rolled runner. Suites are **strict TypeScript** compiled via `Test/tsconfig.json` into gitignored `.test-dist/` and run against the **compiled** `lib/` build, so `npm run build` must pass first.
</subsystem_role>

<directory_map>
## Directory Map

* **`node/`** — Unified Node.js & Bun test runner & suites (runtime auto-detected via `process.versions.bun`)
  * `run.ts` — Orchestrator spawning compiled `.test-dist/node/modules/*.test.js` suites in child processes (`NO_PROXY` set automatically under Bun)
  * `helpers/` — `TestRunner.ts` (base class), `assertions.ts` (`assert.*`), `fixtures.ts` (shared data)
  * `modules/*.test.ts` — 14 integration test suites (shared across Node & Bun)
* **`tsconfig.json`** — Strict TypeScript compiler config emitting to repo-root `.test-dist/`
</directory_map>

<test_suites>
## The 14 suites

`crud` · `transaction` · `read` · `aggregation` · `auth` · `http-api` · `tcp-auth` · `tcp-noauth` · `tcp-transaction` · `tcp-tls` · `crash-recovery` · `mcp-confirm` · `mcp-functional` · `cache-options`
</test_suites>

<commands>
## Commands

```bash
npm run node-test              # all suites under Node (ask before running — slow)
npm run node-test crud         # one suite under Node — run directly, no permission needed
npm run bun-test               # all suites under Bun (ask before running — slow)
npm run bun-test crud          # one suite under Bun — run directly, no permission needed
```
</commands>

<authoring_guide>
## Why child processes

`new AxioDB()` is a **singleton** — a second instance in the same process throws. `run.js` therefore spawns one `node` (or `bun`) child per suite with `cwd` at the repo root. Never require two DB instances in one suite.

## Writing a suite

```ts
import TestRunner = require('../helpers/TestRunner');
import { assert } from '../helpers/assertions';
import fixtures = require('../helpers/fixtures');
import * as fs from 'fs';
import { AxioDB } from '../../../axiodb.js';   // compiled output, not source/

class MyTests extends TestRunner {
  constructor() { super('My Test Suite'); }
  async setUp(): Promise<void> { /* rm old temp dir, init DB with { HTTP: false, CustomPath: <temp> } */ }
  async tearDown(): Promise<void> { /* rm -rf the temp dir */ }
  async runTests(): Promise<void> {
    await this.describe('Group', async () => {
      await this.test('does the thing', async () => {
        assert.isSuccess(await this.collection.insert(fixtures.sampleUser()));
      });
    });
  }
}
export = MyTests;
```

Then register the compiled module path (`./modules/<name>.test.js`) in the `testModules` map in `run.ts` (key = suite name used on CLI).
</authoring_guide>

<hard_rules>
## Hard rules

* Require from `../../../lib/...` — tests run against the build. Rebuild before trusting results.
* Use `fixtures` for data, not inline literals, where a fixture fits.
* Always clean up in `setUp()` **and** `tearDown()` — leave no temp dirs; tests must be re-runnable and parallel-safe.
* A `setUp()`/`runTests()` throw already counts as a failure (see `TestRunner.run`) — don't swallow it.
* `fixtures.ts` is shared; changing it ripples across suites.
* `Test/` uses `Test/tsconfig.json` (`strict: true`, no `any`, CommonJS `export =`); ESLint still ignores `Test/**`.
</hard_rules>

<done_checklist>
## Done for this folder

- [ ] `npm run build` first, then the affected suite(s) green
- [ ] New/changed feature has a suite; new suite registered in `run.ts`
- [ ] Temp dirs cleaned; no leaked DB instances; CI gates (auth, tcp-*, http-api, mcp-functional, crud/transaction/read/crash-recovery/mcp-confirm) considered
</done_checklist>
