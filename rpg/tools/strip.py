#!/usr/bin/env python3
"""Base64 data URI を外した作業コピーを作る。
usage: strip.py <full.html> <src/game.html> <src/assets.json>"""
import re, json, sys, hashlib
src, out, assets = sys.argv[1:4]
text = open(src, encoding='utf-8').read()
PAT = re.compile(r'data:[A-Za-z0-9/+.\-]+;base64,[A-Za-z0-9+/=]{2000,}')
store = []
def rep(m):
    store.append(m.group(0)); return '__ASSET_%d__' % (len(store)-1)
stripped = PAT.sub(rep, text)
open(out, 'w', encoding='utf-8', newline='').write(stripped)
json.dump(store, open(assets, 'w'), ensure_ascii=False)
print('assets:', len(store), 'stripped bytes:', len(stripped.encode()), 'sha256(original):', hashlib.sha256(text.encode()).hexdigest()[:16])
