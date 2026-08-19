/**
 * Installs the scan surface and runs xray over it, leaving the merged findings
 * in `<workDir>/findings.json` for `build-db.mjs` to consume.
 *
 * The surface has two halves. The top packages by downloads are installed in
 * batches, every one an *optional* dependency so that a package that fails —
 * wrong platform, dead `latest`, impossible engines — is skipped instead of
 * sinking its whole batch. The stack fixtures in `fixtures/stacks.json` are
 * small dependency sets that mirror what people actually install together;
 * scanning their trees covers thousands of transitive packages the download
 * chart alone would never surface.
 *
 * Install scripts never run. xray parses files and executes nothing, so the
 * pipeline reads untrusted packages without ever giving them a process.
 *
 * Knobs, all env vars: TOP_N (500), BATCH_SIZE (40), STACKS (comma-separated
 * subset, `none` to skip), WORK_DIR (.work), XRAY_BIN (node_modules/.bin/xray,
 * then PATH).
 */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { npmTopDownloads } from 'npm-high-impact'

const root = fileURLToPath(new URL('..', import.meta.url))

// A zero or NaN batch size would loop forever or silently skip the top half
// of the scan, so the knobs are validated rather than coerced. TOP_N=0 is
// legitimate: it scans only the stacks.
function intKnob(value, fallback, min, label) {
  if (value === undefined || value === '') return fallback
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < min) {
    throw new Error(`${label} must be an integer of at least ${min}, got ${JSON.stringify(value)}`)
  }
  return parsed
}

const topN = intKnob(process.env.TOP_N, 500, 0, 'TOP_N')
const batchSize = intKnob(process.env.BATCH_SIZE, 40, 1, 'BATCH_SIZE')
const workDir = path.resolve(root, process.env.WORK_DIR ?? '.work')

function xrayBin() {
  if (process.env.XRAY_BIN) return process.env.XRAY_BIN
  const local = path.join(root, 'node_modules', '.bin', 'xray')
  return existsSync(local) ? local : 'xray'
}

function run(command, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      ...options,
      shell: process.platform === 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => (stdout += chunk))
    child.stderr.on('data', (chunk) => (stderr += chunk))
    child.on('error', (error) => resolve({ code: -1, stdout, stderr: String(error) }))
    child.on('close', (code) => resolve({ code, stdout, stderr }))
  })
}

async function loadStacks() {
  const all = JSON.parse(await readFile(path.join(root, 'fixtures', 'stacks.json'), 'utf8'))
  const filter = process.env.STACKS
  if (filter === undefined) return all
  if (filter === '' || filter === 'none') return {}
  const wanted = new Set(filter.split(','))
  return Object.fromEntries(Object.entries(all).filter(([name]) => wanted.has(name)))
}

function fixtureList(stacks) {
  const fixtures = []
  for (const [name, deps] of Object.entries(stacks)) {
    fixtures.push({ name: `stack-${name}`, deps })
  }
  const top = npmTopDownloads.slice(0, topN)
  for (let i = 0; i * batchSize < top.length; i++) {
    const batch = top.slice(i * batchSize, (i + 1) * batchSize)
    fixtures.push({
      name: `top-${String(i).padStart(3, '0')}`,
      deps: Object.fromEntries(batch.map((pkg) => [pkg, 'latest'])),
    })
  }
  return fixtures
}

async function install(fixture) {
  const dir = path.join(workDir, 'fixtures', fixture.name)
  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true })
  await writeFile(
    path.join(dir, 'package.json'),
    JSON.stringify(
      {
        name: `compat-db-fixture-${fixture.name}`,
        private: true,
        // Optional so that one unresolvable or platform-bound package cannot
        // fail the batch it happens to share.
        optionalDependencies: fixture.deps,
      },
      null,
      2,
    ),
  )
  await writeFile(
    path.join(dir, '.npmrc'),
    ['ignore-scripts=true', 'strict-peer-dependencies=false', 'engine-strict=false', ''].join('\n'),
  )
  const result = await run('pnpm', ['install'], { cwd: dir })
  if (result.code !== 0) {
    console.warn(`✗ ${fixture.name}: install failed\n${result.stderr.slice(-2000)}`)
    return undefined
  }
  return dir
}

function mergeReport(byPackage, report) {
  const seen = byPackage.get(report.package)
  if (seen === undefined) {
    byPackage.set(report.package, report)
    return
  }
  for (const finding of report.findings) {
    const existing = seen.findings.find((f) => f.dependency === finding.dependency)
    if (existing === undefined) {
      seen.findings.push(finding)
    } else {
      // The same rules build-db applies across versions, so nothing is lost
      // before it gets there: the stronger severity wins, origins widen.
      if (finding.severity === 'devDependency') {
        existing.severity = 'devDependency'
      }
      if (existing.origin !== finding.origin) {
        existing.origin = 'both'
      }
    }
  }
}

const stacks = await loadStacks()
const fixtures = fixtureList(stacks)
console.log(
  `Scanning ${Object.keys(stacks).length} stacks and the top ${topN} packages in ${fixtures.length} fixtures.`,
)

const byPackage = new Map()
const failedInstalls = []
let scanned = 0

for (const fixture of fixtures) {
  const dir = await install(fixture)
  if (dir === undefined) {
    failedInstalls.push(fixture.name)
    continue
  }
  const result = await run(xrayBin(), ['--json', dir])
  if (result.code !== 0 || result.stdout.trim() === '') {
    console.warn(`✗ ${fixture.name}: xray failed\n${result.stderr.slice(-2000)}`)
    failedInstalls.push(fixture.name)
    continue
  }
  const reports = JSON.parse(result.stdout)
  for (const report of reports) {
    mergeReport(byPackage, report)
  }
  scanned++
  console.log(`✓ ${fixture.name}: ${reports.length} packages with findings`)
}

if (scanned === 0) {
  console.error('Every fixture failed; refusing to write an empty scan.')
  process.exit(1)
}
if (failedInstalls.length * 2 > fixtures.length) {
  console.error(
    `${failedInstalls.length} of ${fixtures.length} fixtures failed; a scan this partial would read as mass removal downstream.`,
  )
  process.exit(1)
}

const reports = [...byPackage.values()].sort((a, b) =>
  a.package < b.package ? -1 : a.package > b.package ? 1 : 0,
)
await writeFile(
  path.join(workDir, 'findings.json'),
  `${JSON.stringify({ topN, stacks: Object.keys(stacks), failedInstalls, reports }, null, 2)}\n`,
)
console.log(
  `${reports.length} packages with findings across ${scanned} fixtures → ${path.join(workDir, 'findings.json')}`,
)
