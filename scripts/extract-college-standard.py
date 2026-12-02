"""从提供的国家标准 DOCX 提取大学评分列，不依赖 Word/第三方库。"""
import json
import re
import sys
from pathlib import Path
from zipfile import ZipFile
from xml.etree import ElementTree as E

root = Path(__file__).resolve().parent.parent
source = Path(sys.argv[1]) if len(sys.argv) > 1 else root.parent / '国家学生体质健康标准（2014年修订）.docx'
ns = {'w': 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}
mapping = {3: ('male','vital'),4:('female','vital'),5:('male','sprint'),6:('female','sprint'),7:('male','reach'),8:('female','reach'),11:('male','jump'),12:('female','jump'),13:('male','pullup'),14:('female','situp'),15:('male','run1000'),16:('female','run800')}
tables = {'male': {}, 'female': {}}
def value(text):
    if "'" in text:
        minute, second = text.replace('"','').split("'")
        return int(minute) * 60 + int(second)
    return float(text) if '.' in text else int(text)
with ZipFile(source) as archive:
    body = E.fromstring(archive.read('word/document.xml')).find('w:body', ns)
    title = ''
    for node in body:
        if node.tag.endswith('}p'):
            text = ''.join(t.text or '' for t in node.findall('.//w:t', ns))
            if text.strip(): title = text
        elif node.tag.endswith('}tbl'):
            match = re.match(r'表1-(\d+)\s', title)
            if not match or int(match[1]) not in mapping: continue
            sex, item = mapping[int(match[1])]
            rows = [[''.join(t.text or '' for t in c.findall('.//w:t', ns)) for c in row.findall('w:tc', ns)] for row in node.findall('w:tr', ns)]
            columns = [rows[0].index('大一大二'), rows[0].index('大三大四')]
            bands = []
            for column in columns:
                # 合并单元格的空阈值不补造得分，例如引体向上的78分档。
                bands.append([[int(row[1]), value(row[column])] for row in rows[1:] if row[1] and row[column]])
            tables[sex][item] = {'source': re.match(r'表1-\d+', title)[0], 'lowerIsBetter': item in ('sprint','run1000','run800'), 'bands': bands}
target = root / 'miniprogram/domain/standards/college-2014.ts'
target.parent.mkdir(parents=True, exist_ok=True)
target.write_text('// 由 scripts/extract-college-standard.py 从用户提供的2014年国家标准提取。\n'
                  'export interface ScoreTable { source: string; lowerIsBetter: boolean; bands: number[][][] }\n'
                  'export const collegeTables: Record<string, Record<string, ScoreTable>> = '
                  + json.dumps(tables, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print('Extracted', sum(len(t) for t in tables.values()), 'college scoring tables')
