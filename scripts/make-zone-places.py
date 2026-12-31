"""Makes utils/zonePlaces.js: where each time zone's own city is.

    python scripts/make-zone-places.py      (needs: pip install tzdata)

From the tz database (public domain): zone.tab has a latitude and longitude for
every zone, tzdata.zi the older names a phone may still report ("Asia/Calcutta",
"America/Montreal"). One tenth of a degree is under half a minute of sunset.
"""
import os, re, tzdata

ROOT = os.path.join(os.path.dirname(tzdata.__file__), 'zoneinfo')
SKIP = ('Etc/', 'US/', 'Canada/', 'Mexico/', 'Brazil/', 'Chile/', 'Antarctica/')

def degrees(text):
    sign, digits = text[0], text[1:]
    whole = 2 if len(digits) in (4, 6) else 3
    d, m = int(digits[:whole]), int(digits[whole:whole + 2])
    return (d + m / 60) * (-1 if sign == '-' else 1)

places = {}
for line in open(os.path.join(ROOT, 'zone.tab'), encoding='utf-8'):
    if line.startswith('#'):
        continue
    _, where, name = line.rstrip('\n').split('\t')[:3]
    lat, lon = re.match(r'([+-]\d+)([+-]\d+)$', where).groups()
    places[name] = (degrees(lat), degrees(lon))
links = [l.split()[1:3] for l in open(os.path.join(ROOT, 'tzdata.zi'), encoding='utf-8') if l.startswith('L ')]
for _ in range(3):  # a link may point at a link
    for target, name in links:
        if target in places and name not in places and '/' in name:
            places[name] = places[target]

rows = ['%s,%.1f,%.1f' % (n, *places[n]) for n in sorted(places) if not n.startswith(SKIP)]
out = os.path.join(os.path.dirname(__file__), '..', 'utils', 'zonePlaces.js')
with open(out, 'w', encoding='utf-8', newline='\n') as f:
    f.write('// Made by scripts/make-zone-places.py from the tz database. Do not edit by hand.\n')
    f.write('// name,latitude,longitude for each time zone. ONE string, so nothing is parsed at launch.\n')
    f.write("export const ZONE_PLACES = `|" + '|\n'.join(rows).replace('|\n', '|') + "|`;\n")
print(len(rows), 'zones', os.path.getsize(out), 'bytes')
