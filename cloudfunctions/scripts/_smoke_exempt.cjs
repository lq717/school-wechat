// All checks own disposable in-memory PostgreSQL; DATABASE_URL is deliberately ignored.
const path = require('node:path')
const {spawnSync} = require('node:child_process')
const result = spawnSync(process.execPath, ['--test', path.resolve(__dirname, '../tests/exemptions.test.cjs')], {
  stdio: 'inherit',
})
if (result.error) console.error(result.error.message)
process.exitCode = result.status ?? 1
