# MarketPASS physical artwork recovery checkpoint

Evidence-only; not a release authorization. Pinned intake commit: 01a3229492cd3db7cbe3315710120c557d9538cc. Source manifest commit: carbizken/autofilm-starter-4d8f66db@801c809736a8e835e806447353429418570de72e.

## Independent archive verification (2026-12-11 UTC)

Read-only local verification: archive paths, SHA-256, dimensions, format, single-frame decode and orientation. Compared sorted tab-separated path/hash/width/height tuples (plus byte_count for showroom) with SHA-256 fingerprints independently computed from the pinned GitHub manifest. Exact archive root prefix removed for vehicle archives only. No original was changed, extracted for publication, registered or uploaded to storage.

| Archive | Records | Archive SHA-256 | Canonical tuple SHA-256 |
| --- | ---: | --- | --- |
| MarketPASS_2027_v6_QX60.zip | 193 | fbf7323924c817d86951c34c434117adc09c4cd4a39249bb5187603d2c744715 | 5d2b2e14dfa8a8fc659f3beeafd733ce17d9a29214f0d35500e276a58008bec4 |
| MarketPASS_2027_v6_QX65.zip | 182 | 37c90945cde2f5d3bf94a9b0f949693e7103906fc25d94d99fcfc8a2e3b34faa | 87ec52789d1f98556356b326e8626d96e4e60c43493c8a7dee1efc616c712373 |
| MarketPASS_2027_v6_QX80.zip | 114 | 05d0c83eee7c17924548d6ea5ddbcb61187a0e684898381f206bfea4cac4ff36 | c63f3084ac382a1847f3398ce0247f1a05ce1c754cd1c8dc78e54237bdf22e20 |
| MarketPASS_Phase1_Reviewed_Originals.zip | 17 | 8c806c42b002fe1dd78b665a6b4cd78417b73158bb1cc2ace4933689f0a63cee | 1b0d2fad6aa8026e0e2ae0a656c5dd202275c04e9b7f9ac2d7477fdc68d86dac |

506/506 fresh archive records matched. No exact duplicates across these four sets, corrupt images or orientation failures. Prior audit reports 210/210 Customer Room records verified from pinned AutoFilm source; not independently decoded again in this pass. Combined reported completeness 716/716, contingent on retaining earlier Customer Room evidence. No remote storage verification is claimed. 477 supplemental images excluded (476 unlisted PNG vehicle exports and one review contact sheet); they are not automatically trusted masters. 490 of 506 audited files had decoder metadata; metadata presence is not itself a defect or approval. The optimizer's metadata-free input policy is unchanged.

Manifest blob SHA values: marketpass 425fe36a3f49b2dca553243d6e0228e39cca23ff; showroom 48ca3dd6641e8d40b85fe4ae5872ce88f9f95c75.

## Corrective development

JPEG frame-count handling corrected in archive and optimizer workers with actual JPEG regression tests, without weakening metadata gates. Candidate commit 6b4e7f51751f39118e67316bb2e46142d7278ffd; isolated GitHub Actions certification run 48696377660 concluded success (synthetic tests and manifest metadata, not hosted bytes).

## Next gates

- Preserve archive hashes and prior Customer Room evidence.
- Map supplemental PNG masters to pinned WebP hero identities through explicit verified records. Never infer approval from filename or transcode a delivery copy as a master.
- Review appearance, vehicle identity, OEM rights and signage, native geometry, and rooftop climate suitability. Showroom manifest includes 9 draft geometry review, 6 baked-OEM-mark holds, 1 unmatched-geometry draft and 1 reference-only record.
- Normalize only approved source candidates to a separate derived revision, never overwrite originals. Review device variants without cropping or upscaling; maintain native aspect ratios.
- Private staging-only intake and digest read-back, revocation and fallback verification, then explicit production approval.

Approved: 0. Production eligible: 0. No production, hosted storage, database, paid generation, or deployment change made.

## Supplementary PNG candidate master review queue

Read-only local inspection found exact sibling PNG paths for all 476 pinned WebP hero records: QX60 189, QX65 179, QX80 108. All 476 candidate PNGs decode successfully, match their paired delivery image pixel dimensions, have normal orientation, and have no decoder-reported metadata. Each candidate's archive path, SHA-256, dimensions and paired pinned delivery SHA-256 is recorded in the local review queue. No unmatched paths. Pairing is evidence for review, not proof of visual equivalence, source provenance, correct composition, licensing or approval. None of the 476 candidates is a pinned master or is eligible for production. No source bytes modified. The next gate is explicit visual/provenance/rights/native-geometry review followed by private staging-only intake.
