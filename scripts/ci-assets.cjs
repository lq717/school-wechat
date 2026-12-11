// Prepare npm component files for static tests without WeChat DevTools.
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
fs.cpSync(path.join(root, 'node_modules/tdesign-miniprogram/miniprogram_dist'),
  path.join(root, 'miniprogram/miniprogram_npm/tdesign-miniprogram'), { recursive: true })
require('./prepare-assets.cjs')
