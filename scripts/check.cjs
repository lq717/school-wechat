// 无额外测试依赖。优先使用本地 TypeScript，也可传入现有编译器路径。
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
process.chdir(root);
let ts;
try {
  ts = require(process.argv[2] || process.env.TYPESCRIPT_PATH || 'typescript');
} catch {
  console.error('请通过 TYPESCRIPT_PATH 或首个参数指定已有的 typescript.js 路径。详见 docs/frontend-plan.md。');
  process.exit(1);
}
const config = ts.readConfigFile('tsconfig.json', ts.sys.readFile);
if (config.error) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'));
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root, { noEmit: true });
const program = ts.createProgram(parsed.fileNames, parsed.options);
const diagnostics = [...parsed.errors, ...ts.getPreEmitDiagnostics(program)];
if (diagnostics.length) {
  console.error(ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCurrentDirectory: () => root, getNewLine: () => '\n', getCanonicalFileName: f => f,
  }));
  process.exit(1);
}
console.log(`PASS TypeScript ${ts.version}`);
// 仅在本次检查进程中转译业务模块，不生成源码旁的 JS 文件。
require.extensions['.ts'] = (mod, filename) => {
  const output = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: filename,
  });
  mod._compile(output.outputText, filename);
};
require('../tests/frontend.cjs').run(root).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
