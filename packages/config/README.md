# @pm/config

Shared tooling presets for the monorepo. It contains no runtime code.

| Export | Use |
| --- | --- |
| `@pm/config/tsconfig/base.json` | Strict TypeScript base: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, NodeNext modules. |
| `@pm/config/tsconfig/node.json` | The base plus Node.js types. |
| `@pm/config/eslint` | `createConfig({ tsconfigRootDir })`: typescript-eslint strict-type-checked plus repo rules (no `any`, no default exports, no `console`). |
| `@pm/config/prettier` | The shared Prettier options. |

## Use

```js
// eslint.config.mjs
import { createConfig } from '@pm/config/eslint';

export default createConfig({ tsconfigRootDir: import.meta.dirname });
```

```json
{ "extends": "@pm/config/tsconfig/node.json" }
```

## Test

```bash
pnpm --filter @pm/config lint
```

## Where to look when it breaks

A rule change here affects every package. Run `pnpm lint` at the repo root to
see the effect everywhere before opening a PR.
