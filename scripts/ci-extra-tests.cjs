// frontend.cjs already runs its imported suites; run every remaining root suite
// in its own process so TypeScript hooks and wx mocks cannot leak between suites.
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const root = path.resolve(__dirname, '..')
const entry = fs.readFileSync(path.join(root, 'tests/frontend.cjs'), 'utf8')
const covered = new Set(['frontend.cjs', ...Array.from(entry.matchAll(/require\(['"]\.\/([^'"]+\.cjs)['"]\)/g), m => m[1])])
const env = { ...process.env, TYPESCRIPT_PATH: path.join(root, 'cloudfunctions/node_modules/typescript/lib/typescript.js') }
const failures = []
for (const file of fs.readdirSync(path.join(root, 'tests')).filter(f => f.endsWith('.cjs') && !covered.has(f)).sort()) {
  console.log('Running supplemental suite:', file)
  const result = spawnSync(process.execPath, [path.join(root, 'tests', file)], { cwd: root, env, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) failures.push(file)
}
if (failures.length) {
  console.error('Failed supplemental suites:', failures.join(', '))
  process.exitCode = 1
}
