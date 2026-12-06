import io
import os
import sys
import zipfile

# 打云函数部署包：必须是标准 zip（正斜杠路径），否则云端 unzip 报
# "zip code format error"。PowerShell 的 Compress-Archive 在部分版本会写反斜杠，不能用。

src = sys.argv[1]
dst = sys.argv[2]

if not os.path.isdir(src):
    print('  × 源目录不存在: ' + src)
    sys.exit(1)
if not os.path.exists(os.path.join(src, 'index.js')):
    print('  × 缺 index.js: ' + src)
    sys.exit(1)

if os.path.exists(dst):
    os.remove(dst)

os.makedirs(os.path.dirname(dst), exist_ok=True)

count = 0
total = 0
with zipfile.ZipFile(dst, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for root, dirs, files in os.walk(src):
        # 部署包不带 node_modules（云端 InstallDependency 会装）
        dirs[:] = [d for d in dirs if d != 'node_modules']
        for fn in sorted(files):
            full = os.path.join(root, fn)
            rel = os.path.relpath(full, src).replace('\\', '/')
            z.write(full, rel)
            count += 1
            total += os.path.getsize(full)

size = os.path.getsize(dst)
print('  √ %s' % os.path.basename(dst))
print('    %d 个文件 · 原始 %.0f KB · 压缩后 %.0f KB' % (count, total / 1024, size / 1024))

# 自检：解压回来确认路径是正斜杠
with zipfile.ZipFile(dst) as z:
    names = z.namelist()
    bad = [n for n in names if '\\' in n]
    print('    zip 内路径含反斜杠: %d 个 %s' % (len(bad), '（正常）' if not bad else '（有问题）'))
    print('    根目录: ' + ', '.join(sorted({n.split("/")[0] for n in names})[:8]))