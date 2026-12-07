#!/usr/bin/env python3
"""Makes app/js/ui/skydata.js: the stars and time zones for the Fireflies
screensaver's night sky (app/js/ui/nightsky.js).

Stars: every star to magnitude 5 from the Hipparcos-based catalogue of
d3-celestial (https://github.com/ofrohn/d3-celestial, data/stars.6.json, BSD
licence), J2000. Each is six characters of the alphabet below: right
ascension (2, tenths of a degree), declination (2, tenths of a degree from
-90), magnitude (1, tenths from -1.5) and B-V colour (1, tenths from -0.4).

Time zones: the latitude of each zone in the system's zone.tab, as one of
four bands: far north (50° and up), north, tropics (within 23.5°), south.

    python3 tools/nightsky.py path/to/stars.6.json [/usr/share/zoneinfo/zone.tab]
"""
import json
import sys

A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
MAX_MAG = 5.0


def enc(n, width):
    n = max(0, min(len(A) ** width - 1, int(round(n))))
    out = ''
    for _ in range(width):
        out = A[n % 64] + out
        n //= 64
    return out


def stars(path):
    out = []
    for f in json.load(open(path))['features']:
        mag = f['properties']['mag']
        if mag > MAX_MAG:
            continue
        ra, dec = f['geometry']['coordinates']
        ra %= 360
        try:
            bv = float(f['properties'].get('bv') or 0.6)
        except ValueError:
            bv = 0.6
        out.append((mag, enc(ra * 10, 2) + enc((dec + 90) * 10, 2) + enc((mag + 1.5) * 10, 1)
                    + enc((max(-0.4, min(2.2, bv)) + 0.4) * 10, 1)))
    out.sort()
    return ''.join(s for _, s in out), len(out)


def lat(s):
    # ±DDMM or ±DDMMSS
    sign = -1 if s[0] == '-' else 1
    return sign * (int(s[1:3]) + int(s[3:5]) / 60)


def zones(path):
    bands = {'F': [], 'N': [], 'T': [], 'S': []}
    for line in open(path):
        if line.startswith('#') or not line.strip():
            continue
        _, coord, name = line.split('\t')[:3]
        i = max(coord.rfind('+'), coord.rfind('-'))
        la = lat(coord[:i])
        band = 'F' if la >= 50 else 'N' if la >= 23.5 else 'T' if la > -23.5 else 'S'
        bands[band].append(name.strip())
    return bands


def main():
    data, count = stars(sys.argv[1])
    bands = zones(sys.argv[2] if len(sys.argv) > 2 else '/usr/share/zoneinfo/zone.tab')
    # North is the default: only the other bands are listed.
    lines = [
        '// Made by tools/nightsky.py; see there for the sources and the encoding.',
        '// ' + str(count) + ' stars to magnitude ' + str(MAX_MAG) + ', brightest first.',
        "export const STARS = '" + data + "';",
        '// Time zones by band (zone.tab); any other is north.',
        'export const ZONES = {',
    ]
    for b in ('F', 'T', 'S'):
        lines.append('  ' + b + ": '" + ' '.join(sorted(bands[b])) + "',")
    lines.append('};')
    open('app/js/ui/skydata.js', 'w').write('\n'.join(lines) + '\n')
    print(count, 'stars;', {b: len(v) for b, v in bands.items()})


main()
