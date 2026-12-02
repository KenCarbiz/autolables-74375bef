"""Validate the vendored original family before recreating RAM font bytes.

Usage: python scripts/build-oem-ram-fonts.py 'Roboto[wdth,wght].ttf'
Requires fonttools. The printed payloads replace regular and bold in
src/lib/factorySticker/render/oemFontAssets.ts; then sync the edge mirror.
"""
import base64, gzip, hashlib, io, sys
from pathlib import Path
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

source = Path(sys.argv[1])
expected = "d7598e12c5dbef095ff8272cfc55da0250bd07fbdecbac8a530b9b277872a134"
assert hashlib.sha256(source.read_bytes()).hexdigest() == expected, "Pinned upstream file differs"
for style, weight in (("Regular", 400), ("Bold", 700)):
    font = TTFont(source)
    axes = {a.axisTag: weight if a.axisTag == "wght" else a.defaultValue for a in font["fvar"].axes}
    instantiateVariableFont(font, axes, inplace=True, updateFontNames=True)
    options = subset.Options()
    options.hinting = False
    options.name_IDs = ["*"]
    options.name_languages = [0x409]
    sub = subset.Subsetter(options=options)
    sub.populate(unicodes=set(range(32, 127)) | {0x00A0, 0x00B0, 0x2013, 0x2019, 0x2022})
    sub.subset(font)
    aliases = {1: "AutoLabels Label Sans", 2: style, 3: f"AutoLabels Label Sans {style} 1",
               4: f"AutoLabels Label Sans {style}", 6: f"AutoLabelsLabelSans-{style}",
               16: "AutoLabels Label Sans", 17: style, 21: "AutoLabels Label Sans", 22: style}
    for name in font["name"].names:
        if name.nameID in aliases:
            name.string = aliases[name.nameID].encode(name.getEncoding())
    font.flavor = None
    data = io.BytesIO()
    font.save(data)
    print(style.lower() + "=" + base64.b64encode(gzip.compress(data.getvalue(), compresslevel=9, mtime=0)).decode())
