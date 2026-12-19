# Production output methodology: native 1920x1080 (comparison and recommendation only)

Extends N1 and N2 of `out/infiniti-artwork/native-output-alternatives-v1.json` without editing it. Nothing is implemented, no provider request is made, no image is
transformed, nothing is spent. Option B (0.75 resample) stays held. Machine-readable form: `production-output-methodology-v1.json`.

## (i) Providers with exact 1920x1080 (official documentation, dated 2026-12-19)
| Provider | Documented size rule | Exact 1920x1080 pixels documented? | Page copy |
| --- | --- | --- | --- |
| OpenAI gpt-image 2.5 / 2.6 | multiples of 16, edge <= 3840, 1:3 to 3:1 | No (1080 not a multiple of 16) | 2026-12-18 |
| Black Forest Labs FLUX.2 | multiples of 16, <= 4 MP; page example 1920x1088 | No | 2026-12-19 |
| Amazon Nova Canvas | 320 to 4096, divisible by 16 | No | 2026-11-15 |
| Adobe Firefly Image 3 (V3) | fixed list (nearest 16:9: 2688x1536) | Not listed | page undated |
| Stability AI (Bedrock page and KB) | fixed ratios, 16:9 is 1344x768; width and height 640 to 1536 | No | 2026-12-12 |
| Google Imagen 4 on Vertex | 16:9 is 1408x768 or 2816x1536; discontinuation date June 30, 2026 stated | No | 2026-12-19 |
| **Runway gen4_image / turbo** | **SDK lists the ratio value 1920:1080**; help centre names 1080p and 720p only | **Documented as the output resolution; delivered size unverified** (not a plain No) | 2026-11-15 (SDK copy); docstring re-read 2026-12-19 |
| Ideogram (API reference and web-app docs) | custom sizes in multiples of 32, at most 4096x4096 pixels | No (1080 not a multiple of 32) | 2026-12-19 |
| Recraft | fixed lists; 16:9 is 1344x768, 1820x1024 or 2688x1536 | No | 2026-12-19 |
| Leonardo | 512 to 1536, multiples of 8 | No (exceeds maximum; may be legacy models) | 2026-12-19 |
| Google Gemini image (Nano Banana) | aspect ratios with 1K/2K/4K tiers | Not documented in the part read (partial read) | 2026-11-01 |

None of the other ten document exact 1920x1080. Runway's SDK documents 1920:1080 as the output resolution (the `ratio` field reads "The resolution of the output image."); the delivered pixel size is unverified without a test generation. Runway is the one unconfirmed candidate for N1. It costs about 0.08 USD per 1080p `gen4_image`
image (0.02 for turbo), states that it does not restrict commercial use, and would need a provider read-back to confirm the delivered size (a paid call this document does not make). As
documented it also fails two requirements: its prompt limit is about 1,000 characters against the frozen 3,126 and 3,041, and no camera or lens-shift control was found. The survey uses official
documents only, is not exhaustive, and should be repeated when a provider announces exact pixel sizes.

## (ii) Deterministic native-size render or composition
Render the Option B scene at exactly 1920x1080 from the pinned virtual geometry and the locked camera (0.65 m, 70 mm, 38 degrees, pitch 0, recorded lens shift); no generated image is resampled.
Two variants: **O2a** the repository's numpy proof renderer (exists; flat mock palettes, not photoreal) and **O2b** a physically based render (candidate: Blender with Cycles; a prototype is proposed, not started).

## Evaluation
| Criterion | O1 native provider (generic) | O1b Runway candidate | O2a proof renderer | O2b physically based render |
| --- | --- | --- | --- | --- |
| Visual quality | strongest if it existed | unknown for this scene; no sample | low (flat mock) | can approach photographic; unproven for this scene |
| Geometry fidelity | weak; checked after the fact | weak: no camera control found; seed random if unset | exact | exact by construction (lens shift support to confirm) |
| Licensing and rights | provider terms, none reviewed | no ownership claimed by Runway, commercial use not restricted; counsel review needed | repository code | Blender GPL, output is the creator's per the official page; assets must be licensed; signs blank |
| Cost | per image at the provider's rate; Runway publishes a 1080p price (about 0.08 USD, turbo 0.02) | about 0.08 USD per 1080p image, retries unknown | compute only | engineering time and compute; neither estimated |
| Provenance and lineage | provider echo; not reproducible | no dated model snapshot documented | fully reproducible | inputs pinned; path-traced noise means QC, not hash, judges re-renders |
| Performance | seconds to a minute (API) | not benchmarked | not benchmarked here | minutes per frame, not benchmarked |
| Rollback | leave dispatch locked | frozen prompts exceed its limit; rewrite and re-pin first | delete outputs | delete outputs; calibration path untouched |

## Recommendation
Choose **O2b** as a no-spend prototype, with O2a as the geometry reference: it is the only option that delivers exact 1920x1080 by construction with no transformation of a generated image, it
fixes geometry by construction, and its unproven part (photorealism) can be tested without spend. Keep the provider path for the private 2560x1440 calibration only. The prototype
(one empty-showroom frame, one lighting state, judged by the existing registration QC and the photographic checklist) needs a distinct owner approval and is not started here.
If the owner wants provider evidence instead, one separately authorised, capped Runway generation could read back the delivered pixel size; it would not answer geometry or the prompt-length problem, and is not requested here.
Owner also confirms that texture sampling inside a renderer is a render input, not a resample of an output image.
