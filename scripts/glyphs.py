#!/usr/bin/env python3
"""Turns the app's fonts (Lora, Instrument Sans; both SIL Open Font License) into plain outlines for
server/src/photos, so a server with no fonts installed can draw a letter. Needs fonttools.
  python3 scripts/glyphs.py"""
import json, pathlib
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.ttLib import TTFont

root = pathlib.Path(__file__).resolve().parent.parent
fonts = root / 'mobile/node_modules/@expo-google-fonts'
faces = {
    'serif': 'lora/400Regular/Lora_400Regular.ttf', 'serifBold': 'lora/700Bold/Lora_700Bold.ttf',
    'sans': 'instrument-sans/400Regular/InstrumentSans_400Regular.ttf', 'sansBold': 'instrument-sans/700Bold/InstrumentSans_700Bold.ttf',
}
chars = [chr(c) for c in range(32, 127)] + list('’‘“”–—·•°é')
out = {}
for name, file in faces.items():
    font = TTFont(fonts / file)
    glyphs, cmap, k = font.getGlyphSet(), font.getBestCmap(), 1000 / font['head'].unitsPerEm
    face = {}
    for ch in chars:
        g = cmap.get(ord(ch))
        if not g: continue
        pen = DecomposingRecordingPen(glyphs); glyphs[g].draw(pen)
        path = []
        for op, pts in pen.value:
            if op == 'qCurveTo':  # implied on-curve points made explicit
                for i, p in enumerate(pts[:-1]):
                    q = pts[i + 1] if i == len(pts) - 2 else ((p[0] + pts[i + 1][0]) / 2, (p[1] + pts[i + 1][1]) / 2)
                    path.append(['Q', *(round(v * k) for v in (*p, *q))])
            else:
                path.append([{'moveTo': 'M', 'lineTo': 'L', 'curveTo': 'C', 'closePath': 'Z', 'endPath': 'Z'}[op], *(round(v * k) for p in pts for v in p)])
        face[ch] = [round(glyphs[g].width * k), ''.join(c[0] + ' '.join(map(str, c[1:])) for c in path)]
    out[name] = face
target = root / 'server/src/photos/glyphs.json'
target.write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')))
print(target, target.stat().st_size // 1024, 'KB')
