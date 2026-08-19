import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildDb, packageName, pairSet } from '../scripts/lib/build.mjs'

const report = (pkg, findings) => ({ package: pkg, findings })
const finding = (dependency, severity, origin = 'types') => ({ dependency, severity, origin })

test('packageName survives scopes and versions', () => {
  assert.equal(packageName('lodash@4.17.21'), 'lodash')
  assert.equal(packageName('@scope/name@1.0.0-rc.1'), '@scope/name')
  assert.equal(packageName('bare'), 'bare')
})

test('devDependency findings enter the database, undeclared ones become candidates', () => {
  const { extensions, candidates } = buildDb({
    reports: [
      report('a@1.0.0', [finding('x', 'devDependency'), finding('y', 'undeclared')]),
    ],
    approved: {},
    denylist: {},
  })
  assert.deepEqual(extensions, {
    a: {
      peerDependencies: { x: '*' },
      peerDependenciesMeta: { x: { optional: true } },
    },
  })
  assert.deepEqual(candidates, { a: { y: { origin: 'types' } } })
})

test('approval promotes an undeclared pair; the denylist beats everything', () => {
  const { extensions, candidates } = buildDb({
    reports: [
      report('a@1.0.0', [
        finding('promoted', 'undeclared'),
        finding('denied-pair', 'devDependency'),
      ]),
      report('bundled@2.0.0', [finding('anything', 'devDependency')]),
    ],
    approved: { a: ['promoted'] },
    denylist: { a: ['denied-pair'], bundled: '*' },
  })
  assert.deepEqual(Object.keys(extensions), ['a'])
  assert.deepEqual(extensions.a.peerDependencies, { promoted: '*' })
  assert.deepEqual(candidates, {})
})

test('the global denylist buries a dependency under every offender', () => {
  const { extensions, candidates } = buildDb({
    reports: [
      report('a@1.0.0', [finding('tape', 'devDependency'), finding('x', 'devDependency')]),
      report('b@1.0.0', [finding('tape', 'undeclared')]),
    ],
    approved: {},
    denylist: { '*': ['tape'] },
  })
  assert.deepEqual(extensions, {
    a: { peerDependencies: { x: '*' }, peerDependenciesMeta: { x: { optional: true } } },
  })
  assert.deepEqual(candidates, {})
})

test('findings merge across versions: strongest severity wins, origins widen', () => {
  const { extensions, candidates } = buildDb({
    reports: [
      report('a@1.0.0', [finding('x', 'undeclared', 'types')]),
      report('a@2.0.0', [finding('x', 'devDependency', 'runtime')]),
      report('a@3.0.0', [finding('y', 'undeclared', 'runtime')]),
      report('a@4.0.0', [finding('y', 'undeclared', 'types')]),
    ],
    approved: {},
    denylist: {},
  })
  assert.deepEqual(extensions.a.peerDependencies, { x: '*' })
  assert.deepEqual(candidates.a, { y: { origin: 'both' } })
})

test('a package importing itself is not a finding worth keeping', () => {
  const { extensions, candidates } = buildDb({
    reports: [report('a@1.0.0', [finding('a', 'devDependency')])],
    approved: {},
    denylist: {},
  })
  assert.deepEqual(extensions, {})
  assert.deepEqual(candidates, {})
})

test('output keys are sorted so reruns produce byte-identical files', () => {
  const { extensions } = buildDb({
    reports: [
      report('zebra@1.0.0', [finding('b', 'devDependency'), finding('a', 'devDependency')]),
      report('aardvark@1.0.0', [finding('z', 'devDependency')]),
    ],
    approved: {},
    denylist: {},
  })
  assert.deepEqual(Object.keys(extensions), ['aardvark', 'zebra'])
  assert.deepEqual(Object.keys(extensions.zebra.peerDependencies), ['a', 'b'])
})

test('pairSet flattens both database and candidate shapes', () => {
  assert.deepEqual(
    [
      ...pairSet({
        a: { peerDependencies: { x: '*' }, peerDependenciesMeta: { x: { optional: true } } },
      }),
    ],
    ['a → x'],
  )
  assert.deepEqual(
    [...pairSet({ a: { y: { origin: 'types' } } }, (deps) => Object.keys(deps))],
    ['a → y'],
  )
})
