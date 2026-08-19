/**
 * Prints the next version to publish: `1.<yyyymmdd>.<n>`. The major is the
 * database format version, the minor is the UTC date, and the patch counts
 * same-day publishes. A data package has no API to promise compatibility for;
 * its version's job is to say how fresh the data is.
 */

import { execFileSync } from 'node:child_process'

const date = new Date().toISOString().slice(0, 10).replaceAll('-', '')

let published = []
try {
  const raw = execFileSync('npm', ['view', '@pnpm/compat-db', 'versions', '--json'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const parsed = JSON.parse(raw)
  published = Array.isArray(parsed) ? parsed : [parsed]
} catch (error) {
  // Only "no such package" means this is the first publish. Any other
  // failure — network, auth, a malformed response — must not masquerade as
  // one, or it would allocate an already-taken version.
  if (!String(error.stderr ?? '').includes('E404')) {
    throw error
  }
}

const today = new RegExp(`^1\\.${date}\\.(\\d+)$`)
const patch = published.reduce((max, version) => {
  const match = today.exec(version)
  return match ? Math.max(max, Number(match[1]) + 1) : max
}, 0)

console.log(`1.${date}.${patch}`)
