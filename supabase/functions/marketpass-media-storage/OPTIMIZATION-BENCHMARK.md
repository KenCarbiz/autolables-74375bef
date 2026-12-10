# Offline optimization benchmark and delivery policy (draft)
Executed on 2026-12-10 with Pillow 12.3.0 / libwebp 1.6.0, three original RGB PNGs from MarketPASS_Phase1_Reviewed_Originals.zip. The exact source hashes were checked against the manifest, 36 encodes completed, nine lossless variants matched the corresponding resized reference pixel-for-pixel. Masters untouched. The benchmark script uses a trusted local archive only, not untrusted upload validation or production worker code.

Mean output kB (decimal), minimum PSNR vs same-size reference (dB), mean aggregate byte reduction vs original source:
| width | quality | kB | min PSNR | reduction |
|---|---|---|---|---|
|780|85|67.4|33.26|97.4%|
|780|90|87.4|33.91|96.6%|
|780|95|123.2|34.49|95.3%|
|780|lossless|414.0|exact|84.0%|
|1280|85|168.9|34.73|93.5%|
|1280|90|218.6|35.76|91.6%|
|1280|95|309.1|36.51|88.1%|
|1280|lossless|1133.3|exact|56.3%|
|1672|85|267.6|35.83|89.7%|
|1672|90|351.8|36.84|86.4%|
|1672|95|507.3|37.82|80.4%|
|1672|lossless|1847.2|exact|28.8%|

Decision: preserve original bytes, use lossless for isolated transparent master assets and any exact-pixel requirement, evaluate quality-95 WebP as a candidate for opaque delivery compositions. No automatic approval on PSNR alone. Validate vehicle paint, badges, wheels, glass, typography, edge halos, alpha, color management and scene geometry with human review and actual composite imagery. Do not use these draft backgrounds as production assets. Native dimensions/aspect preserved with integer rounding; no crop/stretch/upscale. Device width is separate from composition profile. Mobile/desktop variants must derive from a reviewed native profile, not crop one profile into another. All delivery variants have their own digest and lineage (source digest, profile, encoder/version, settings, dimensions). Never infer a color or vehicle configuration from compression tests. For real worker require bounded decode, safe ICC handling, EXIF removal, single-frame validation, verified byte readback and approvals. Use responsive srcset/sizes and precompute variants; no transforms on customer read. No storage writes, paid generation, deployment or production changes. The complete vehicle library has not been benchmarked. Source archive is not in this repository.

Run: python scripts/marketpass-media/benchmark-optimization.py /path/to/MarketPASS_Phase1_Reviewed_Originals.zip
