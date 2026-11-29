// 将运行时图标字体改为内嵌资源。npm 构建会继续使用处理后的组件发布目录。
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const font = fs.readFileSync(path.join(root, 'miniprogram/assets/fonts/tdesign.woff'));
if (font.toString('ascii', 0, 4) !== 'wOFF') throw new Error('图标字体不是有效 WOFF 文件');
const face = '@font-face{font-family:t;src:url(data:font/woff;base64,' + font.toString('base64') + ') format("woff");font-weight:400;font-style:normal;}';
for (const directory of ['node_modules/tdesign-miniprogram/miniprogram_dist', 'miniprogram/miniprogram_npm/tdesign-miniprogram']) {
  const file = path.join(root, directory, 'icon/icon.wxss');
  if (!fs.existsSync(file)) continue;
  const original = fs.readFileSync(file, 'utf8');
  if (!original.includes('font-family:t')) throw new Error('TDesign 字体结构变化，请核查组件版本');
  const next = original.replace(/@font-face\s*\{[^}]*\}/, face);
  if (next === original && !original.includes('data:font/woff')) throw new Error('未能处理图标字体');
  if (next !== original) fs.writeFileSync(file, next);
}
// qrcode-generator 为无依赖 CommonJS 包，保持与微信 npm 构建相同的入口位置。
const target = path.join(root, 'miniprogram/miniprogram_npm/qrcode-generator');
fs.mkdirSync(target, { recursive: true });
fs.copyFileSync(require.resolve('qrcode-generator'), path.join(target, 'index.js'));
const license = path.join(root, 'node_modules/qrcode-generator/LICENSE');
if (fs.existsSync(license)) fs.copyFileSync(license, path.join(target, 'LICENSE'));
console.log('PASS 本地图标字体与预约二维码资源已准备');
