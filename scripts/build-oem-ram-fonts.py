"""Validate the vendored original family before recreating RAM font bytes.

Usage: python scripts/build-oem-ram-fonts.py 'Roboto[wdth,wght].ttf'
Requires fonttools and zopfli. The printed WOFF payloads replace regular and
bold in src/lib/factorySticker/render/oemFontAssets.ts and the printed advances
replace its ADVANCE rows; then sync the edge mirror.
"""
import base64, hashlib, io, sys
from pathlib import Path
from fontTools import subset
from fontTools.ttLib import TTFont, sfnt
from fontTools.varLib.instancer import instantiateVariableFont

sfnt.USE_ZOPFLI = True
source = Path(sys.argv[1])
expected = "d7598e12c5dbef095ff8272cfc55da0250bd07fbdecbac8a530b9b277872a134"
assert hashlib.sha256(source.read_bytes()).hexdigest() == expected, "Pinned upstream file differs"
unicodes = list(range(32, 127)) + [0x00A0, 0x00B0, 0x2013, 0x2019, 0x2022]
ligatures = ("ffi", "ffl", "fi", "fl")
for style, weight in (("Regular", 400), ("Bold", 700)):
    font = TTFont(source)
    axes = {a.axisTag: weight if a.axisTag == "wght" else a.defaultValue for a in font["fvar"].axes}
    instantiateVariableFont(font, axes, inplace=True, updateFontNames=True)
    options = subset.Options()
    options.hinting = False
    options.name_IDs = ["*"]
    options.name_languages = [0x409]
    # Neither output kerns and nothing turns the fraction forms on: only the ligatures the renderer measures stay.
    options.layout_features = ["liga"]
    options.drop_tables += ["GPOS", "GDEF", "STAT", "gasp"]
    sub = subset.Subsetter(options=options)
    sub.populate(unicodes=set(unicodes))
    sub.subset(font)
    aliases = {1: "AutoLabels Label Sans", 2: style, 3: f"AutoLabels Label Sans {style} 1",
               4: f"AutoLabels Label Sans {style}", 6: f"AutoLabelsLabelSans-{style}",
               16: "AutoLabels Label Sans", 17: style, 21: "AutoLabels Label Sans", 22: style}
    for name in font["name"].names:
        if name.nameID in aliases:
            name.string = aliases[name.nameID].encode(name.getEncoding())
    cmap, hmtx = font.getBestCmap(), font["hmtx"].metrics
    formed = {first + "".join(lig.Component): lig.LigGlyph
              for lookup in font["GSUB"].table.LookupList.Lookup for table in lookup.SubTable
              if hasattr(table, "ligatures") for first, ligs in table.ligatures.items() for lig in ligs}
    assert sorted(formed) == sorted(ligatures), "The renderer measures exactly these ligatures"
    # U+00A0 stays in the font but is not measured: the renderer never sets it in this face.
    advances = [hmtx[cmap[u]][0] for u in unicodes if u != 0x00A0] + [hmtx[formed[s]][0] for s in ligatures]
    font.flavor = "woff"
    data = io.BytesIO()
    font.save(data)
    print(style.lower() + "=" + base64.b64encode(data.getvalue()).decode())
    print(style.lower() + "Advance=" + " ".join(map(str, advances)))
