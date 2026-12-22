"""Download the reference photos used for comparison sheets into scratch
(never into the repository). fetch_refs.py OUT_DIR"""
import json
import os
import sys
import time
import urllib.request

OBS = [16611272, 92177653, 8990657, 32228128, 55825410, 168756836, 70762249,
       71681146, 78932997, 2803273, 43014017, 89110417]
UA = {'User-Agent': 'tree-reference-study/1.0'}
out = sys.argv[1]
os.makedirs(out, exist_ok=True)
for oid in OBS:
    req = urllib.request.Request('https://api.inaturalist.org/v1/observations/%d' % oid, headers=UA)
    obs = json.load(urllib.request.urlopen(req, timeout=30))['results'][0]
    for i, ph in enumerate(obs['photos'][:4]):
        url = ph['url'].replace('square', 'large')
        path = os.path.join(out, '%d_%d.jpg' % (oid, i))
        if not os.path.exists(path):
            data = urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60).read()
            open(path, 'wb').write(data)
        print(oid, i, ph.get('license_code'), url, flush=True)
    time.sleep(1.1)
