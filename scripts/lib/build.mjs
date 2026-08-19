/**
 * The pure heart of the pipeline: findings in, database out. Everything here
 * is deterministic — same findings, same curation files, same output — so the
 * database is a function of the current scan, and an entry whose finding
 * stops reproducing disappears on its own. Pruning is not a feature; it is
 * the absence of one.
 */

/** `name@version` → `name`, surviving the `@` in a scope. */
export function packageName(spec) {
  const at = spec.lastIndexOf('@')
  return at > 0 ? spec.slice(0, at) : spec
}

function isDenied(denylist, name, dep) {
  // The `'*'` package entry lists dependencies denied everywhere: test and
  // benchmark harnesses reached only from test files that a package without
  // an `exports` map happens to ship. They are never a repair worth making.
  if (Array.isArray(denylist['*']) && denylist['*'].includes(dep)) {
    return true
  }
  const entry = denylist[name]
  return entry === '*' || (Array.isArray(entry) && entry.includes(dep))
}

function isApproved(approved, name, dep) {
  return Array.isArray(approved[name]) && approved[name].includes(dep)
}

function mergeOrigin(a, b) {
  if (a === undefined) return b
  return a === b ? a : 'both'
}

function sortedObject(entries) {
  return Object.fromEntries(entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
}

/**
 * @param reports xray reports, possibly covering several versions of a package
 * @param approved `undeclared`-class pairs a human promoted into the database
 * @param denylist pairs (or whole packages, with `'*'`) that must never enter it
 * @returns `{ extensions, candidates }` — the database, and the review queue
 * of `undeclared`-class pairs that are in neither curation file yet
 */
export function buildDb({ reports, approved, denylist }) {
  /** @type {Map<string, Map<string, { severity: string, origin: string }>>} */
  const pairs = new Map()
  for (const report of reports) {
    const name = packageName(report.package)
    for (const finding of report.findings) {
      const dep = finding.dependency
      if (dep === name || isDenied(denylist, name, dep)) {
        continue
      }
      let deps = pairs.get(name)
      if (deps === undefined) {
        deps = new Map()
        pairs.set(name, deps)
      }
      const seen = deps.get(dep)
      deps.set(dep, {
        // The stronger signal wins: observed in one version's devDependencies
        // is enough to trust the pair, whatever other versions say.
        severity:
          seen?.severity === 'devDependency' || finding.severity === 'devDependency'
            ? 'devDependency'
            : 'undeclared',
        origin: mergeOrigin(seen?.origin, finding.origin),
      })
    }
  }

  const extensions = {}
  const candidates = {}
  for (const [name, deps] of pairs) {
    const accepted = []
    for (const [dep, info] of deps) {
      if (info.severity === 'devDependency' || isApproved(approved, name, dep)) {
        accepted.push(dep)
      } else {
        ;(candidates[name] ??= {})[dep] = { origin: info.origin }
      }
    }
    if (accepted.length > 0) {
      extensions[name] = {
        // `*` on purpose, as in xray's own output: the goal is to make an
        // already-installed package reachable, not to constrain its version.
        peerDependencies: sortedObject(accepted.map((dep) => [dep, '*'])),
        peerDependenciesMeta: sortedObject(accepted.map((dep) => [dep, { optional: true }])),
      }
    }
  }

  return {
    extensions: sortedObject(Object.entries(extensions)),
    candidates: sortedObject(
      Object.entries(candidates).map(([name, deps]) => [name, sortedObject(Object.entries(deps))]),
    ),
  }
}

/** The `pkg → dep` pairs of a database or candidate file, as a flat set. */
export function pairSet(byName, depsOf = (value) => Object.keys(value.peerDependencies ?? value)) {
  const set = new Set()
  for (const [name, value] of Object.entries(byName)) {
    for (const dep of depsOf(value)) {
      set.add(`${name} → ${dep}`)
    }
  }
  return set
}
