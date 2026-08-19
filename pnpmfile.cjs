'use strict'

const { extensions } = require('./db.json')

/**
 * Adds the database's optional peer dependencies to a manifest. A dependency
 * the package already declares anywhere — as a regular, optional or peer
 * dependency — is left alone: the package author's own range always wins over
 * the database's `*`.
 *
 * Exported separately from the hook so tests can feed it a manifest and a
 * database without going through pnpm.
 */
function applyExtensions(pkg, db) {
  const ext = db[pkg.name]
  if (!ext) {
    return pkg
  }
  for (const [dep, range] of Object.entries(ext.peerDependencies)) {
    if (
      pkg.dependencies?.[dep] !== undefined ||
      pkg.optionalDependencies?.[dep] !== undefined ||
      pkg.peerDependencies?.[dep] !== undefined
    ) {
      continue
    }
    pkg.peerDependencies = { ...pkg.peerDependencies, [dep]: range }
    pkg.peerDependenciesMeta = { ...pkg.peerDependenciesMeta, [dep]: { optional: true } }
  }
  return pkg
}

module.exports = {
  applyExtensions,
  hooks: {
    readPackage: (pkg) => applyExtensions(pkg, extensions),
  },
}
