# `@pnpm/compat-db`

A generated database of `packageExtensions` that repair popular npm packages
whose shipped files depend on things they never declared.

Such a package works under a hoisted `node_modules` because its undeclared
import resolves by accident against a sibling. Under pnpm's strict layout — and
especially under a global virtual store — the accident stops happening. Each
entry here declares the missing package as an *optional peer dependency* with
the range `*`: enough to make an already-installed package reachable, never
enough to force one in or constrain its version.

The entries are found by [`@pnpm/xray`](https://github.com/pnpm/xray), which
parses every file a package ships — executable code and type declarations
alike — and reports the modules it names but does not declare. A daily
pipeline runs it over the most-downloaded packages on the registry and over
fixture projects mirroring the stacks people actually install, and turns the
findings into this database. Yarn maintains the hand-curated equivalent as
`@yarnpkg/extensions`; this is the generated one.

## Using it

Add the database as a [config dependency](https://pnpm.io/config-dependencies)
and point pnpm at its hook:

```yaml
# pnpm-workspace.yaml
configDependencies:
  '@pnpm/compat-db': 1.20260819.0+sha512-…
pnpmfile:
  - node_modules/.pnpm-config/@pnpm/compat-db/pnpmfile.cjs
```

The hook adds each entry's optional peers to the matching manifests during
resolution. A dependency the package's author declared themselves — in
`dependencies`, `optionalDependencies` or `peerDependencies` — is never
touched: the database only fills silence, it never overrules. (A
`devDependencies` entry does not count as declared; it is not installed for
consumers, which is exactly the gap being repaired.)

Config dependencies are pinned to an exact version with an integrity hash, so
the database updates when you choose to update it, not when we publish. The
daily cadence buys freshness at the moment you update.

## Where the entries come from

xray classifies every finding, and the pipeline trusts the classes differently:

- **`devDependency`** — the missing package sits in the offender's own
  `devDependencies`. The author knew about it, built against it, and shipped
  references to it. These enter the database automatically.
- **`undeclared`** — the name appears nowhere in the manifest. More often a
  bundler artifact, a generator template or an optional integration, so these
  only *propose* themselves: they land in `data/candidates.json` and enter the
  database when a human moves the pair into `data/approved.json`.

The database is a pure function of the current scan and the two curation
files. Nothing remembers yesterday's entries: when a package fixes its
manifest, its entry stops reproducing and falls out of the next day's diff on
its own. The one guard is against the scan itself breaking — a run that would
remove more than 30% of an established database aborts instead of opening a
mass-deletion PR.

## The files

| File | Maintained by | Role |
| --- | --- | --- |
| `db.json` | the pipeline | The database. Ships in the package, applied by `pnpmfile.cjs`. |
| `data/candidates.json` | the pipeline | `undeclared`-class pairs awaiting review. |
| `data/approved.json` | humans | Candidate pairs promoted into the database. |
| `data/denylist.json` | humans | Pairs that must never enter it. A `"*"` *value* denies a whole package; the `"*"` *key* lists dependencies — test and benchmark harnesses — denied under every offender. |

Reviewing a daily PR is three questions: are the added `devDependency` entries
plausible, is anything in the removals surprising, and do any candidates
deserve promotion? To promote, add the pair to `data/approved.json`; to bury a
false positive forever, add it to `data/denylist.json`. Either edit takes
effect in the same PR's regeneration or the next day's.

## Running the pipeline yourself

```sh
pnpm install
pnpm run update        # generate findings, then rebuild db.json
```

`generate` installs the scan surface into `.work/` — every package as an
*optional* dependency so one broken or platform-bound package cannot sink its
batch, always with `ignore-scripts`, since xray parses files and executes
nothing. Knobs, all environment variables:

| Variable | Default | Meaning |
| --- | --- | --- |
| `TOP_N` | `500` | How many top-download packages to scan. |
| `BATCH_SIZE` | `40` | Packages per install batch. |
| `STACKS` | all | Comma-separated subset of `fixtures/stacks.json`; `none` skips them. |
| `XRAY_BIN` | `node_modules/.bin/xray`, then `PATH` | The scanner to run. |
| `WORK_DIR` | `.work` | Where fixtures and findings live. |
| `ALLOW_MASS_REMOVAL` | unset | Lets `build-db` past the 30% removal guard. |

## Versioning

Published versions are `1.<yyyymmdd>.<n>`: the major is the database format
version, the rest says how fresh the data is. A data package has no API to
promise compatibility for. Publishing happens automatically when a merge to
`main` changes `db.json`, `pnpmfile.cjs` or `package.json`, and can be
dispatched by hand.

## License

MIT
