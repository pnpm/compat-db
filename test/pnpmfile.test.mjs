import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'

const require = createRequire(import.meta.url)
const { applyExtensions, hooks } = require('../pnpmfile.cjs')

const db = {
  'some-package': {
    peerDependencies: { 'missing-types': '*', 'missing-runtime': '*' },
    peerDependenciesMeta: {
      'missing-types': { optional: true },
      'missing-runtime': { optional: true },
    },
  },
}

test('a package the database knows gains optional peers', () => {
  const pkg = applyExtensions({ name: 'some-package', version: '1.0.0' }, db)
  assert.deepEqual(pkg.peerDependencies, { 'missing-types': '*', 'missing-runtime': '*' })
  assert.deepEqual(pkg.peerDependenciesMeta, {
    'missing-types': { optional: true },
    'missing-runtime': { optional: true },
  })
})

test('a package the database does not know is returned untouched', () => {
  const pkg = { name: 'other-package', version: '1.0.0' }
  assert.equal(applyExtensions(pkg, db), pkg)
  assert.equal(pkg.peerDependencies, undefined)
})

test('a dependency the author declared anywhere is left alone', () => {
  const pkg = applyExtensions(
    {
      name: 'some-package',
      dependencies: { 'missing-runtime': '^2.0.0' },
      peerDependencies: { 'missing-types': '^1.0.0' },
    },
    db,
  )
  assert.equal(pkg.dependencies['missing-runtime'], '^2.0.0')
  assert.equal(pkg.peerDependencies['missing-types'], '^1.0.0')
  assert.equal(pkg.peerDependenciesMeta?.['missing-types'], undefined)
})

test('the shipped hook applies the shipped database without throwing', () => {
  const pkg = hooks.readPackage({ name: 'not-in-any-database', version: '0.0.0' })
  assert.equal(pkg.name, 'not-in-any-database')
})
