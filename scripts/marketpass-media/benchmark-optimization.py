import hashlib, io, json, math, sys, zipfile
from PIL import Image, ImageChops, ImageStat, features

NAMES = ['assets/hyundai/candidate-02.png', 'assets/infiniti/candidate-02.png', 'assets/nissan/blank-sign-dusk-candidate.png']
WIDTHS = [780, 1280, 1672]
QUALITIES = [85, 90, 95, 100]

def run(path):
    result = []
    with zipfile.ZipFile(path) as archive:
        manifest = json.loads(archive.read('phase1-reviewed-originals.json'))
        expected = {x['path']: x for x in manifest['entries']}
        for name in NAMES:
            raw = archive.read(name)
            digest = hashlib.sha256(raw).hexdigest()
            assert digest == expected[name]['sha256']
            with Image.open(io.BytesIO(raw)) as im:
                assert im.format == 'PNG' and im.mode == 'RGB' and im.n_frames == 1 and not im.info
                assert im.size == (expected[name]['width'], expected[name]['height'])
                im.load()
                for width in WIDTHS:
                    height = round(im.height * width / im.width)
                    assert width <= im.width and height <= im.height
                    reference = im.resize((width, height), Image.Resampling.LANCZOS) if width != im.width else im.copy()
                    for quality in QUALITIES:
                        target = io.BytesIO()
                        reference.save(target, format='WEBP', quality=quality, lossless=quality == 100, method=4)
                        data = target.getvalue()
                        with Image.open(io.BytesIO(data)) as decoded:
                            decoded.load()
                            assert decoded.size == reference.size and decoded.mode == 'RGB' and decoded.n_frames == 1
                            mse = sum(v*v for v in ImageStat.Stat(ImageChops.difference(reference, decoded)).rms)/3
                            psnr = None if mse == 0 else round(10*math.log10(255*255/mse), 2)
                            if quality == 100: assert mse == 0
                        result.append(dict(source=name, sourceSha=digest, sourceBytes=len(raw), width=width, height=height, quality=quality, lossless=quality==100, bytes=len(data), sha256=hashlib.sha256(data).hexdigest(), psnr=psnr))
    return dict(pillow=Image.__version__, webp=features.version('webp'), approved=False, source='Phase1 reviewed originals (draft backgrounds only)', records=result)

if __name__ == '__main__':
    print(json.dumps(run(sys.argv[1]), indent=2))
