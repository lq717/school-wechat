const path = require('node:path')
const fs = require('node:fs')
const root = path.resolve(__dirname, '..')
let ts
try { ts = require(process.env.TYPESCRIPT_PATH || 'typescript') }
catch { throw new Error('请先 npm install，或设置 TYPESCRIPT_PATH 指向已有 typescript.js') }
const config = ts.readConfigFile(path.join(root, 'tsconfig.json'), ts.sys.readFile)
if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'))
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root,
  process.argv.includes('--check') ? { noEmit: true } : {})
const program = ts.createProgram(parsed.fileNames, parsed.options)
const diagnostics = [...parsed.errors, ...ts.getPreEmitDiagnostics(program)]
if (diagnostics.length) {
  console.error(ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCurrentDirectory: () => root, getNewLine: () => '\n', getCanonicalFileName: f => f,
  }))
  process.exit(1)
}
if (!process.argv.includes('--check')) {
  const generated = path.resolve(root, 'dist', '.build')
  if (path.resolve(parsed.options.outDir) !== generated || !generated.startsWith(root + path.sep)) {
    throw new Error('编译产物目录必须位于 cloudfunctions/dist/.build')
  }
  fs.rmSync(generated, { recursive: true, force: true })
  const emitted = program.emit()
  if (emitted.emitSkipped) process.exit(1)
}
console.log(process.argv.includes('--check') ? 'PASS backend typecheck' : 'PASS backend compile')
