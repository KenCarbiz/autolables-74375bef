# Production output methodology: native 1920x1080 (comparison and recommendation only)

Extends N1 and N2 of `out/infiniti-artwork/native-output-alternatives-v1.json` without editing it. Nothing is implemented, no provider request is made, no image is
transformed, nothing is spent. Option B (0.75 resample) stays held. Machine-readable form: `production-output-methodology-v1.json`.

## (i) Providers with exact 1920x1080 (official documentation, dated)
| Provider | Documented size rule | 1920x1080? | Source copy |
| --- | --- | --- | --- |
| OpenAI gpt-image 2.5 / 2.6 | multiples of 16, edge <= 3840, 1:3 to 3:1, 655,360 to 8,294,400 px | No (1080 not a multiple of 16) | 2026-12-18 |
| Black Forest Labs FLUX.2 | multiples of 16, <= 4 MP; page example 1920x1088 | No | 2026-12-19 |
| Amazon Nova Canvas | 320 to 4096, divisible by 16, under 4,194,304 px | No | 2026-11-15 |
| Adobe Firefly Image 3 (V3) | fixed list (nearest 16:9: 2688x1536) | Not listed | unknown |
| Stability AI APIs | fixed aspect-ratio sizes (16:9 is 1344x768) | Not listed | unknown |
| Google Imagen 4 on Vertex | aspect ratio and a 1K/2K tier; no pixel sizes listed | Not documented | 2026-11-16 |

None documents exact 1920x1080. N1 stays unmet. The survey is not exhaustive and should be repeated if a provider announces exact or arbitrary pixel sizes.

## (ii) Deterministic native-size render or composition
Render the Option B scene at exactly 1920x1080 from the pinned virtual geometry and the locked camera (0.65 m, 70 mm, 38 degrees, pitch 0, recorded lens shift); no generated image is resampled.
Two variants: **O2a** the repository's numpy proof renderer (exists; flat mock palettes, not photoreal) and **O2b** a physically based render (candidate: Blender with Cycles; a prototype is proposed, not started).

## Evaluation
| Criterion | O1 native provider | O2a proof renderer | O2b physically based render |
| --- | --- | --- | --- |
| Visual quality | strongest if it existed | low (flat mock) | can approach photographic; unproven for this scene |
| Geometry fidelity | weak; checked after the fact | exact | exact by construction (lens shift support to confirm) |
| Licensing and rights | provider terms, none reviewed | repository code | Blender GPL, output is the creator's per the official page; assets must be licensed; signs blank |
| Cost | per image, unpublished at this size | compute only | engineering time and compute; neither estimated |
| Provenance and lineage | provider echo; not reproducible | fully reproducible | inputs pinned; path-traced noise means QC, not hash, judges re-renders |
| Performance | seconds to a minute (API) | not benchmarked here | minutes per frame, not benchmarked |
| Rollback | leave dispatch locked | delete outputs | delete outputs; calibration path untouched |

## Recommendation
Choose **O2b** as a no-spend prototype, with O2a as the geometry reference: it is the only option that delivers exact 1920x1080 with no transformation of a generated image, it
fixes geometry by construction, and its unproven part (photorealism) can be tested without spend. Keep the provider path for the private 2560x1440 calibration only. The prototype
(one empty-showroom frame, one lighting state, judged by the existing registration QC and the photographic checklist) needs a distinct owner approval and is not started here.
Owner also confirms that texture sampling inside a renderer is a render input, not a resample of an output image.
