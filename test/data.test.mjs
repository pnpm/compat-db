import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

const read = async (file) => JSON.parse(await readFile(new URL(`../${file}`, import.meta.url), 'utf8'))

const isSorted = (keys) => keys.every((key, i) => i === 0 || keys[i - 1] < key)

test('db.json has the published shape, sorted', async () => {
  const db = await read('db.json')
  assert.equal(db.formatVersion, 1)
  assert.ok(isSorted(Object.keys(db.extensions)))
  for (const [name, ext] of Object.entries(db.extensions)) {
    assert.deepEqual(Object.keys(ext).sort(), ['peerDependencies', 'peerDependenciesMeta'], name)
    for (const [dep, range] of Object.entries(ext.peerDependencies)) {
      assert.equal(range, '*', `${name} → ${dep}`)
      assert.deepEqual(ext.peerDependenciesMeta[dep], { optional: true }, `${name} → ${dep}`)
      assert.notEqual(dep, name, `${name} must not extend itself`)
    }
    assert.ok(isSorted(Object.keys(ext.peerDependencies)), name)
  }
})

test('the curation files hold names mapped to dependency lists', async () => {
  const approved = await read('data/approved.json')
  for (const [name, deps] of Object.entries(approved)) {
    assert.ok(Array.isArray(deps) && deps.every((dep) => typeof dep === 'string'), name)
  }
  const denylist = await read('data/denylist.json')
  for (const [name, deps] of Object.entries(denylist)) {
    assert.ok(
      deps === '*' || (Array.isArray(deps) && deps.every((dep) => typeof dep === 'string')),
      name,
    )
  }
})

test('nothing denylisted survives into the database', async () => {
  const db = await read('db.json')
  const denylist = await read('data/denylist.json')
  for (const dep of denylist['*'] ?? []) {
    for (const [name, ext] of Object.entries(db.extensions)) {
      assert.equal(ext.peerDependencies[dep], undefined, `${name} → ${dep} is denied globally yet present`)
    }
  }
  for (const [name, deps] of Object.entries(denylist)) {
    if (name === '*') continue
    const ext = db.extensions[name]
    if (ext === undefined) continue
    assert.notEqual(deps, '*', `${name} is denylisted entirely yet present`)
    for (const dep of deps) {
      assert.equal(ext.peerDependencies[dep], undefined, `${name} → ${dep} is denylisted yet present`)
    }
  }
})

test('candidates carry an origin and never duplicate database pairs', async () => {
  const db = await read('db.json')
  const candidates = await read('data/candidates.json')
  for (const [name, deps] of Object.entries(candidates)) {
    for (const [dep, info] of Object.entries(deps)) {
      assert.ok(['runtime', 'types', 'both'].includes(info.origin), `${name} → ${dep}`)
      assert.equal(
        db.extensions[name]?.peerDependencies[dep],
        undefined,
        `${name} → ${dep} is both a candidate and an entry`,
      )
    }
  }
})
