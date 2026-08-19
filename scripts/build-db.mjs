/**
 * Turns `<workDir>/findings.json` into the committed database and review
 * queue, and writes a markdown summary of what changed to
 * `<workDir>/summary.md` for the update PR's body.
 *
 * The database it writes is a pure function of the findings and the two
 * curation files, so a pair that stops reproducing is dropped without anyone
 * having to notice it. The one guard is against the scan itself being broken:
 * a run that would remove more than 30% of an established database aborts
 * instead, because that shape means the pipeline failed, not that a third of
 * npm fixed their manifests overnight. ALLOW_MASS_REMOVAL=1 overrides it.
 */

import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { buildDb, pairSet } from './lib/build.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const workDir = path.resolve(root, process.env.WORK_DIR ?? '.work')

async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT' && fallback !== undefined) return fallback
    throw error
  }
}

const findings = await readJson(path.join(workDir, 'findings.json'))
const approved = await readJson(path.join(root, 'data', 'approved.json'))
const denylist = await readJson(path.join(root, 'data', 'denylist.json'))
const previousDb = await readJson(path.join(root, 'db.json'), { extensions: {} })
const previousCandidates = await readJson(path.join(root, 'data', 'candidates.json'), {})

const { extensions, candidates } = buildDb({ reports: findings.reports, approved, denylist })

const before = pairSet(previousDb.extensions)
const after = pairSet(extensions)
const added = [...after].filter((pair) => !before.has(pair))
const removed = [...before].filter((pair) => !after.has(pair))

// Removing one or two pairs is normal churn at any size; beyond that, losing
// more than 30% of the database in one run means the scan broke, and the rule
// holds even while the database is small enough that 30% is a handful.
if (removed.length >= 3 && removed.length * 10 > before.size * 3 && !process.env.ALLOW_MASS_REMOVAL) {
  console.error(
    `This run removes ${removed.length} of ${before.size} pairs — that is a broken scan, not a healed ecosystem. Set ALLOW_MASS_REMOVAL=1 if it truly is one.`,
  )
  process.exit(1)
}

const candidateDeps = (deps) => Object.keys(deps)
const candidatesBefore = pairSet(previousCandidates, candidateDeps)
const candidatesAfter = pairSet(candidates, candidateDeps)
const newCandidates = [...candidatesAfter].filter((pair) => !candidatesBefore.has(pair))
const resolvedCandidates = [...candidatesBefore].filter((pair) => !candidatesAfter.has(pair))

await writeFile(
  path.join(root, 'db.json'),
  `${JSON.stringify({ formatVersion: 1, extensions }, null, 2)}\n`,
)
await writeFile(
  path.join(root, 'data', 'candidates.json'),
  `${JSON.stringify(candidates, null, 2)}\n`,
)

function section(title, pairs) {
  if (pairs.length === 0) return []
  const shown = pairs.slice(0, 50).map((pair) => `- ${pair}`)
  if (pairs.length > 50) shown.push(`- …and ${pairs.length - 50} more`)
  return [`### ${title} (${pairs.length})`, '', ...shown, '']
}

const summary = [
  `The database holds ${after.size} pairs across ${Object.keys(extensions).length} packages; ` +
    `${candidatesAfter.size} candidate pairs await review in \`data/candidates.json\`.`,
  '',
  ...section('Added to the database', added),
  ...section('Removed from the database', removed),
  ...section('New candidates', newCandidates),
  ...section('Candidates resolved', resolvedCandidates),
  ...(added.length + removed.length + newCandidates.length + resolvedCandidates.length === 0
    ? ['Nothing changed.', '']
    : []),
].join('\n')

await writeFile(path.join(workDir, 'summary.md'), summary)
console.log(summary)
