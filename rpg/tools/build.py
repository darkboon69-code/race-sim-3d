#!/usr/bin/env python3
"""作業コピーにBase64を再注入して単一HTMLを生成し、資産のバイト一致を検証する。
usage: build.py <src/game.html> <src/assets.json> <out.html>"""
import re, json, sys
game, assets, out = sys.argv[1:4]
store = json.load(open(assets))
text = open(game, encoding='utf-8').read()
used = set()
def rep(m):
    i = int(m.group(1)); used.add(i); return store[i]
built = re.sub(r'__ASSET_(\d+)__', rep, text)
missing = set(range(len(store))) - used
if missing: sys.exit('ERROR: assets dropped from game.html: %s' % sorted(missing))
if '__ASSET_' in built: sys.exit('ERROR: unresolved placeholder')
open(out, 'w', encoding='utf-8', newline='').write(built)
print('built', out, len(built.encode()), 'bytes; assets', len(store))
