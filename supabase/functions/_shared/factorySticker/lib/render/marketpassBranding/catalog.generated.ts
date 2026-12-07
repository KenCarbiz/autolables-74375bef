// GENERATED — do not edit.
// Mirror of src/lib/factorySticker/render/marketpassBranding/catalog.generated.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import type { MarketpassBrandingArt, MarketpassBrandingVariant } from "./types.ts";
export const MARKETPASS_BRANDING_CATALOG_SHA256 = "9d114ff6837da0c9d8ac512a48d42a51be5d96b506c455440323d8e2b07b764a";
export const MARKETPASS_BRANDING_SHAPE_ORDER = ["vertical", "square", "wide"] as const;
export const MARKETPASS_BRANDING_STYLE_ORDER = ["OEM Style", "Modern", "National Brand Focus", "Dealership Spotlight", "Clean & Minimal"] as const;
export const MARKETPASS_BRANDING_VARIANTS: readonly MarketpassBrandingVariant[] = [
    {
        "id": "v-oem-admin",
        "shape": "vertical",
        "style": "OEM Style",
        "title": "Manufacturer Header",
        "description": "A light manufacturer-first layout with stacked MarketPASS branding and a restrained dark footer.",
        "benefits": [
            "Puts the approved manufacturer mark first",
            "Fits new and CPO displays",
            "Keeps the scan area visually separate"
        ],
        "preview": "/marketpass-branding/v-oem-admin.svg",
        "previewSha256": "68c6e93f60edc08d7397bd551c28d2cb4a908a05f9675203f18876e9a677fef0",
        "previewAspect": 0.826
    },
    {
        "id": "v-modern-admin",
        "shape": "vertical",
        "style": "Modern",
        "title": "Orange Sweep",
        "description": "A navy masthead and orange sweep draw the eye to the centered vehicle QR.",
        "benefits": [
            "Makes MarketPASS easy to spot",
            "Creates a bright field around the QR",
            "Carries a plain-language scan invitation"
        ],
        "preview": "/marketpass-branding/v-modern-admin.svg",
        "previewSha256": "3399cd983eafe30b9d9c97c4de1d96c89e2e8749cf62c895be2a195462428b77",
        "previewAspect": 0.913
    },
    {
        "id": "v-national-admin",
        "shape": "vertical",
        "style": "National Brand Focus",
        "title": "Feature Grid",
        "description": "A dark retail treatment with orange scan brackets and four labeled shopping features.",
        "benefits": [
            "Highlights market value, details, payments and scheduling",
            "Gives the scan area a clear visual anchor",
            "Creates a consistent group-wide look"
        ],
        "preview": "/marketpass-branding/v-national-admin.svg",
        "previewSha256": "8e752ad00d6ffcebaa760b0cfdee0e456395b94e6462a968fb378a51daf82f84",
        "previewAspect": 0.887
    },
    {
        "id": "v-dealer-admin",
        "shape": "vertical",
        "style": "Dealership Spotlight",
        "title": "Dealer Masthead",
        "description": "Dealer identity leads above the MarketPASS wordmark and centered vehicle QR.",
        "benefits": [
            "Makes the store recognizable at the window",
            "Supports an approved dealer mark or name",
            "Keeps co-branding in a predictable order"
        ],
        "preview": "/marketpass-branding/v-dealer-admin.svg",
        "previewSha256": "f56c4b40fbfa77729e6766d93c2f1a5a6b6bbb4d567d3b423d96c96479b3e729",
        "previewAspect": 0.909
    },
    {
        "id": "w-oem-board",
        "shape": "wide",
        "style": "OEM Style",
        "title": "Factory Split",
        "description": "A clean QR-left treatment with a thin divider, gray sweep and MarketPASS wordmark.",
        "benefits": [
            "Complements understated manufacturer layouts",
            "Separates the scan and messaging zones",
            "Fits a long footer slot"
        ],
        "preview": "/marketpass-branding/w-oem-board.svg",
        "previewSha256": "ec5a1f611d39000f6fdf6c0c119d4772f4e7d39f07eff967f9ab1730b7268d15",
        "previewAspect": 2.341
    },
    {
        "id": "w-modern-board",
        "shape": "wide",
        "style": "Modern",
        "title": "Diagonal Split",
        "description": "A bright QR pane meets a dark navy message pane at an orange diagonal.",
        "benefits": [
            "Gives the code a clean white field",
            "Makes the scan invitation prominent",
            "Pairs well with modern retail layouts"
        ],
        "preview": "/marketpass-branding/w-modern-board.svg",
        "previewSha256": "f28e7e45241c86b9486a80a44710e38d250f5fa095a804ccc30bd67e8fcbb244",
        "previewAspect": 2.329
    },
    {
        "id": "w-national-board",
        "shape": "wide",
        "style": "National Brand Focus",
        "title": "Orange Automotive Sweep",
        "description": "An orange leading field, automotive silhouette and large MarketPASS mark form a high-impact banner.",
        "benefits": [
            "Makes MarketPASS the primary identity",
            "Carries the QR and headline side by side",
            "Keeps autoFILM attribution in view"
        ],
        "preview": "/marketpass-branding/w-national-board.svg",
        "previewSha256": "753a4399e47102150fc00d28778b793ffd4b8bd16dd1389d0bfdd08aa86217ac",
        "previewAspect": 2.084
    },
    {
        "id": "w-dealer-board",
        "shape": "wide",
        "style": "Dealership Spotlight",
        "title": "Co-Branded Header",
        "description": "A split dealer and MarketPASS masthead sits over a QR-left retail layout.",
        "benefits": [
            "Gives the store and program shared prominence",
            "Preserves room for a larger dealer identity",
            "Carries a direct shopper invitation"
        ],
        "preview": "/marketpass-branding/w-dealer-board.svg",
        "previewSha256": "0b9b5641c4e89f5004882f1f49d44a64d728c68c04d36aef7e8e51397e8b722c",
        "previewAspect": 2.081
    },
    {
        "id": "w-oem-showcase",
        "shape": "wide",
        "style": "OEM Style",
        "title": "Bracketed Right Scan",
        "description": "A navy title band and compact message sit to the left of an orange-bracketed QR.",
        "benefits": [
            "Leaves the left side for the scan invitation",
            "Makes good use of shallow sticker space",
            "Supports a subdued manufacturer layout"
        ],
        "preview": "/marketpass-branding/w-oem-showcase.svg",
        "previewSha256": "ac1675218aa1baa677e86f3463b11aaca21688a5a5326ac5eb85f71bd06f4bf0",
        "previewAspect": 2.333
    },
    {
        "id": "w-modern-showcase",
        "shape": "wide",
        "style": "Modern",
        "title": "Digital Vehicle Guide",
        "description": "An orange-striped masthead, four feature icons and a right-side QR create a horizontal shopper guide.",
        "benefits": [
            "Shows shoppers what they get after scanning",
            "Provides a clearly labeled icon row",
            "Works as a recurring retailer treatment"
        ],
        "preview": "/marketpass-branding/w-modern-showcase.svg",
        "previewSha256": "d58c82cad6168fc4539ec2f0eb753c6d2388e61af10a2e9265807e579485297f",
        "previewAspect": 2.217
    },
    {
        "id": "w-national-showcase",
        "shape": "wide",
        "style": "National Brand Focus",
        "title": "Premium Automotive Guide",
        "description": "A dark automotive banner pairs a blue silhouette with a right-side QR and a feature strip.",
        "benefits": [
            "Makes the program recognizable across stores",
            "Fits four short benefit cues in one row",
            "Visually separates the white scan field"
        ],
        "preview": "/marketpass-branding/w-national-showcase.svg",
        "previewSha256": "f5632949c3d916913817faf589e77933e352491d50451efd8041cb37dfb3b972",
        "previewAspect": 2.283
    },
    {
        "id": "w-minimal-showcase",
        "shape": "wide",
        "style": "Clean & Minimal",
        "title": "High-Contrast Print",
        "description": "A white banner uses a compact wordmark, thin divider and simple scan instructions.",
        "benefits": [
            "Uses little color coverage",
            "Keeps the QR and call to action prominent",
            "Suits visually busy sticker layouts"
        ],
        "preview": "/marketpass-branding/w-minimal-showcase.svg",
        "previewSha256": "9f76687a83c68672accd2b4093f07bc90adb40e3c408114e530e5f2eec4d95a2",
        "previewAspect": 2.312
    },
    {
        "id": "w-oem-compact",
        "shape": "wide",
        "style": "OEM Style",
        "title": "Compact Navy Badge",
        "description": "A tapered navy badge carries MarketPASS while a separate QR sits at the right edge.",
        "benefits": [
            "Leaves space for surrounding sticker data",
            "Uses a short, recognizable brand mark",
            "Fits a dedicated shallow strip when QR size permits"
        ],
        "preview": "/marketpass-branding/w-oem-compact.svg",
        "previewSha256": "0957caf22476d9ef7eea1ba15a335e7cdd12148615d37d7415ba1c41186dd2d7",
        "previewAspect": 3.579
    },
    {
        "id": "w-modern-compact",
        "shape": "wide",
        "style": "Modern",
        "title": "Compact Striped Guide",
        "description": "A shallow navy strip combines orange diagonal stripes, a small guide label and an adjacent QR.",
        "benefits": [
            "Carries Modern styling into a shallow slot",
            "Keeps the message short",
            "Reserves a separate square scan field"
        ],
        "preview": "/marketpass-branding/w-modern-compact.svg",
        "previewSha256": "96bbc3eff7b4c258a14f9252995f27892c3962532289fd28535e7e8fe3fd82af",
        "previewAspect": 3.385
    },
    {
        "id": "w-national-compact",
        "shape": "wide",
        "style": "National Brand Focus",
        "title": "Compact Automotive Badge",
        "description": "A dark badge adds a small automotive silhouette above the MarketPASS wordmark, with QR at right.",
        "benefits": [
            "Keeps the premium cue in a small footprint",
            "Carries a consistent national-brand mark",
            "Retains a high-contrast scan field"
        ],
        "preview": "/marketpass-branding/w-national-compact.svg",
        "previewSha256": "1c62ecc527d6c02ad6856aaf24931c9dc1215e45ddeb687e53f8cfe8d8671fb5",
        "previewAspect": 3.5
    },
    {
        "id": "w-minimal-compact",
        "shape": "wide",
        "style": "Clean & Minimal",
        "title": "Compact Outlined Badge",
        "description": "A white outlined badge shows MarketPASS and autoFILM beside a separate QR.",
        "benefits": [
            "Uses a low-ink treatment",
            "Includes autoFILM attribution in the badge",
            "Fits a narrow footer when QR size permits"
        ],
        "preview": "/marketpass-branding/w-minimal-compact.svg",
        "previewSha256": "891ec736e3883d8e78c89b46fa3ff3173f14f7a67371c462c0c56b15e02a204f",
        "previewAspect": 3.41
    },
    {
        "id": "v-oem-proof",
        "shape": "vertical",
        "style": "OEM Style",
        "title": "Safety-Panel Companion",
        "description": "A navy title strip, short invitation and bracketed QR mirror the example next to government ratings.",
        "benefits": [
            "Fits a dedicated side-by-side slot",
            "Keeps the ratings block visually independent",
            "Carries a direct scan invitation"
        ],
        "preview": "/marketpass-branding/v-oem-proof.svg",
        "previewSha256": "67b06a6a12011426cc0a0738c5a8dd5761e6f55b0a3cb8ffb992d712d9c0e0c4",
        "previewAspect": 0.829
    },
    {
        "id": "v-modern-proof",
        "shape": "vertical",
        "style": "Modern",
        "title": "Stacked Digital Guide",
        "description": "A striped dark masthead leads into a centered QR with four compact feature callouts beneath.",
        "benefits": [
            "Keeps key digital tools visible in a portrait slot",
            "Maintains a clear reading order",
            "Provides a compact co-branded footer"
        ],
        "preview": "/marketpass-branding/v-modern-proof.svg",
        "previewSha256": "db666a00c94aeb459a9b2ba5d591ff99e9e6d0f0323eae0921e0e96957847aa7",
        "previewAspect": 0.759
    },
    {
        "id": "v-national-proof",
        "shape": "vertical",
        "style": "National Brand Focus",
        "title": "Stacked Premium Guide",
        "description": "A navy portrait block combines an automotive silhouette, centered QR and a compact benefits strip.",
        "benefits": [
            "Carries national branding beside existing data panels",
            "Clusters short benefits below the scan",
            "Leaves the QR on a white field"
        ],
        "preview": "/marketpass-branding/v-national-proof.svg",
        "previewSha256": "0cb12f17c8e55ab871d79bacf2d21ca947056d1da2825cf62a9d643aa282787a",
        "previewAspect": 0.767
    },
    {
        "id": "v-minimal-proof",
        "shape": "vertical",
        "style": "Clean & Minimal",
        "title": "Stacked Print Treatment",
        "description": "A white portrait block places the MarketPASS lockup over a centered QR and concise scan copy.",
        "benefits": [
            "Limits color coverage",
            "Keeps the call to action readable",
            "Pairs with dense black-and-white sticker data"
        ],
        "preview": "/marketpass-branding/v-minimal-proof.svg",
        "previewSha256": "5ec08531bb477b10a5bf9abc24f971fa405916f343d0fff86c8424e9ee1ac9ef",
        "previewAspect": 0.741
    },
    {
        "id": "s-oem",
        "shape": "square",
        "style": "OEM Style",
        "title": "Manufacturer Square",
        "description": "A manufacturer-led square adapts the restrained header, centered QR and dark attribution footer.",
        "benefits": [
            "Fits a square placement",
            "Keeps the maker identity prominent",
            "Provides room around the scan area"
        ],
        "preview": "/marketpass-branding/s-oem.svg",
        "previewSha256": "5eccb50fa7536185b93ac4f4104e9e2d0d95cd7851803fbd45734f0d5c325cf5",
        "previewAspect": 1
    },
    {
        "id": "s-modern",
        "shape": "square",
        "style": "Modern",
        "title": "Sweep Square",
        "description": "A navy header and orange sweep lead to a centered QR and short shopper invitation.",
        "benefits": [
            "Carries the Modern treatment into square slots",
            "Uses color to separate header and scan zones",
            "Makes the call to action easy to find"
        ],
        "preview": "/marketpass-branding/s-modern.svg",
        "previewSha256": "27c7957824b0b9284b0c58e788a58185669e92d3ddac095cc8b999785fdf9dd1",
        "previewAspect": 1
    },
    {
        "id": "s-national",
        "shape": "square",
        "style": "National Brand Focus",
        "title": "Retail Square",
        "description": "A navy premium block combines a silhouette, white scan tile and compact shopping cues.",
        "benefits": [
            "Gives MarketPASS strong visual presence",
            "Provides multiple reasons to scan",
            "Creates a consistent group-wide look"
        ],
        "preview": "/marketpass-branding/s-national.svg",
        "previewSha256": "d616344afa54a5c10b62bb4d273bf32d31ffba03817d25208c660ea64cc4085b",
        "previewAspect": 1
    },
    {
        "id": "s-dealer",
        "shape": "square",
        "style": "Dealership Spotlight",
        "title": "Dealer Square",
        "description": "A dealer-first masthead and simple co-branding frame a centered QR in a square.",
        "benefits": [
            "Accommodates a dealer name or approved mark",
            "Retains a prominent local identity",
            "Fits a balanced square placement"
        ],
        "preview": "/marketpass-branding/s-dealer.svg",
        "previewSha256": "71aa47422ef6b8d3768377a3ba61fa9e91d437d231559f03350b8f8e9365042a",
        "previewAspect": 1
    },
    {
        "id": "s-minimal",
        "shape": "square",
        "style": "Clean & Minimal",
        "title": "Print Square",
        "description": "A white square keeps the lockup, scan tile and instruction in a high-contrast stack.",
        "benefits": [
            "Uses light color coverage",
            "Places the QR at the center of the layout",
            "Fits dense print compositions"
        ],
        "preview": "/marketpass-branding/s-minimal.svg",
        "previewSha256": "ee580d9bc302409a17dc065812f1a079a05f984b588d22f742148929c85aed3a",
        "previewAspect": 1
    }
];
export const MARKETPASS_BRANDING_ART: Readonly<Record<string, MarketpassBrandingArt>> = { "v-oem-admin": { "w": 240, "h": 282, "ops": [{ "k": "r", "x": 0, "y": 0, "w": 240, "h": 282, "rx": 11, "f": "#ffffff" }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M103.0 24q17-19 34 0q-5 7-13 8l-4-13l-4 13q-8-1-13-8Z", "f": "#10263a" }, { "k": "t", "x": 120, "y": 46, "a": "c", "runs": [{ "s": "MANUFACTURER", "size": 12, "b": true, "f": "#10263a" }], "slot": "manufacturer" }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M15 56H225", "f": null, "s": "#59636c", "sw": 1 }, { "k": "t", "x": 120, "y": 83, "a": "c", "runs": [{ "s": "Market", "size": 27, "b": true, "f": "#10263a" }, { "s": "PASS", "size": 27, "b": true, "f": "#ee5705" }] }, { "k": "t", "x": 120, "y": 223, "a": "c", "runs": [{ "s": "Explore this vehicle", "size": 14, "b": true, "f": "#10263a" }] }, { "k": "t", "x": 120, "y": 240, "a": "c", "runs": [{ "s": "Details  \u00B7  Market value  \u00B7  Payments", "size": 10, "b": false, "f": "#10263a" }] }, { "k": "r", "x": 0, "y": 254, "w": 240, "h": 28, "rx": 6, "f": "#081a2a" }, { "k": "t", "x": 120, "y": 272, "a": "c", "runs": [{ "s": "Powered by ", "size": 11, "b": false, "f": "#ffffff" }, { "s": "auto", "size": 11, "b": true, "f": "#ffffff" }, { "s": "FILM", "size": 11, "b": true, "f": "#ee5705" }] }, { "k": "r", "x": 1, "y": 1, "w": 238, "h": 280, "rx": 10, "f": null, "s": "#10263a", "sw": 2 }], "qr": { "x": 72, "y": 92, "size": 96 }, "slots": ["manufacturer"] }, "v-modern-admin": { "w": 240, "h": 282, "ops": [{ "k": "r", "x": 0, "y": 0, "w": 240, "h": 282, "rx": 11, "f": "#ffffff" }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M0 9Q0 0 10 0H230Q240 0 240 10V83Q120.0 58 0 96Z", "f": "#10263a" }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M0 91Q115.0 56 240 82Q120.0 61 0 106Z", "f": "#ee5705" }, { "k": "t", "x": 120, "y": 41, "a": "c", "runs": [{ "s": "Market", "size": 33, "b": true, "f": "#ffffff" }, { "s": "PASS", "size": 33, "b": true, "f": "#ee5705" }] }, { "k": "t", "x": 120, "y": 60, "a": "c", "runs": [{ "s": "POWERED BY autoFILM", "size": 10, "b": true, "f": "#ffffff" }] }, { "k": "t", "x": 120, "y": 223, "a": "c", "runs": [{ "s": "Go beyond the window sticker.", "size": 14, "b": true, "f": "#10263a" }] }, { "k": "t", "x": 120, "y": 240, "a": "c", "runs": [{ "s": "Details  \u00B7  Market value  \u00B7  Payments", "size": 10, "b": false, "f": "#10263a" }] }, { "k": "t", "x": 120, "y": 270, "a": "c", "runs": [{ "s": "Powered by ", "size": 11, "b": false, "f": "#10263a" }, { "s": "auto", "size": 11, "b": true, "f": "#10263a" }, { "s": "FILM", "size": 11, "b": true, "f": "#ee5705" }] }, { "k": "r", "x": 1, "y": 1, "w": 238, "h": 280, "rx": 10, "f": null, "s": "#10263a", "sw": 2 }], "qr": { "x": 72, "y": 99, "size": 96 }, "slots": [] }, "v-national-admin": { "w": 240, "h": 282, "ops": [{ "k": "r", "x": 0, "y": 0, "w": 240, "h": 282, "rx": 11, "f": "#081a2a" }, { "k": "t", "x": 120, "y": 43, "a": "c", "runs": [{ "s": "Market", "size": 34, "b": true, "f": "#ffffff" }, { "s": "PASS", "size": 34, "b": true, "f": "#ee5705" }] }, { "k": "t", "x": 120, "y": 63, "a": "c", "runs": [{ "s": "THE DIGITAL VEHICLE EXPERIENCE", "size": 10, "b": true, "f": "#ffffff" }] }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M67.0 98v-11h11 M162.0 87h11v11 M67.0 182v11h11 M162.0 193h11v-11", "f": null, "s": "#ee5705", "sw": 2.5 }, { "k": "p", "tx": 34, "ty": 213, "sc": 0.667, "d": "M3 15v-3l2-2 2-5h10l2 5 2 2v3H3zm2-5h14M5 15v3m14-3v3M7 13h1m8 0h1", "f": null, "s": "#ee5705", "sw": 1.2 }, { "k": "t", "x": 42, "y": 241, "a": "c", "runs": [{ "s": "Details", "size": 9, "b": true, "f": "#ffffff" }] }, { "k": "p", "tx": 86, "ty": 213, "sc": 0.667, "d": "M3 20h18M5 16v-4m5 4V9m5 7V6m5 10V3M4 8l5-3 4 1 7-4", "f": null, "s": "#ee5705", "sw": 1.2 }, { "k": "t", "x": 94, "y": 241, "a": "c", "runs": [{ "s": "Value", "size": 9, "b": true, "f": "#ffffff" }] }, { "k": "p", "tx": 138, "ty": 213, "sc": 0.667, "d": "M6 3h12v18H6zM8 6h8v4H8zm1 7h1m4 0h1m-6 4h1m4 0h1", "f": null, "s": "#ee5705", "sw": 1.2 }, { "k": "t", "x": 146, "y": 241, "a": "c", "runs": [{ "s": "Payments", "size": 9, "b": true, "f": "#ffffff" }] }, { "k": "p", "tx": 190, "ty": 213, "sc": 0.667, "d": "M3 6h18v15H3zM7 3v5m10-5v5M3 10h18m-13 5h2m4 0h2", "f": null, "s": "#ee5705", "sw": 1.2 }, { "k": "t", "x": 198, "y": 241, "a": "c", "runs": [{ "s": "Schedule", "size": 9, "b": true, "f": "#ffffff" }] }, { "k": "r", "x": 0, "y": 254, "w": 240, "h": 28, "rx": 6, "f": "#ee5705" }, { "k": "t", "x": 120, "y": 272, "a": "c", "runs": [{ "s": "Powered by ", "size": 11, "b": false, "f": "#ffffff" }, { "s": "auto", "size": 11, "b": true, "f": "#ffffff" }, { "s": "FILM", "size": 11, "b": true, "f": "#ffffff" }] }, { "k": "r", "x": 1, "y": 1, "w": 238, "h": 280, "rx": 10, "f": null, "s": "#10263a", "sw": 2 }], "qr": { "x": 72, "y": 92, "size": 96 }, "slots": [] }, "v-dealer-admin": { "w": 240, "h": 282, "ops": [{ "k": "r", "x": 0, "y": 0, "w": 240, "h": 282, "rx": 11, "f": "#ffffff" }, { "k": "p", "tx": 71, "ty": 9, "sc": 0.98, "d": "M0 17Q15 10 31 10Q50 -4 72 7Q85 13 100 17Q82 15 69 11Q48 1 36 10Q57 10 65 14Q31 10 0 17Z", "f": "#ee5705" }, { "k": "t", "x": 120, "y": 43, "a": "c", "runs": [{ "s": "Dealership name", "size": 19, "b": true, "f": "#10263a" }], "slot": "dealer" }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M15 56H225", "f": null, "s": "#59636c", "sw": 1 }, { "k": "t", "x": 120, "y": 83, "a": "c", "runs": [{ "s": "Market", "size": 27, "b": true, "f": "#10263a" }, { "s": "PASS", "size": 27, "b": true, "f": "#ee5705" }] }, { "k": "t", "x": 120, "y": 223, "a": "c", "runs": [{ "s": "Your vehicle, your way.", "size": 14, "b": true, "f": "#10263a" }], "it": true }, { "k": "t", "x": 120, "y": 240, "a": "c", "runs": [{ "s": "Details  \u00B7  Market value  \u00B7  Payments", "size": 10, "b": false, "f": "#10263a" }] }, { "k": "r", "x": 0, "y": 254, "w": 240, "h": 28, "rx": 6, "f": "#081a2a" }, { "k": "t", "x": 120, "y": 272, "a": "c", "runs": [{ "s": "Powered by ", "size": 11, "b": false, "f": "#ffffff" }, { "s": "auto", "size": 11, "b": true, "f": "#ffffff" }, { "s": "FILM", "size": 11, "b": true, "f": "#ee5705" }] }, { "k": "r", "x": 1, "y": 1, "w": 238, "h": 280, "rx": 10, "f": null, "s": "#10263a", "sw": 2 }], "qr": { "x": 72, "y": 92, "size": 96 }, "slots": ["dealer"] }, "w-oem-board": { "w": 720, "h": 306, "ops": [{ "k": "r", "x": 0, "y": 0, "w": 720, "h": 306, "rx": 12, "f": "#ffffff" }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M277 32v238", "f": null, "s": "#59636c", "sw": 2 }, { "k": "t", "x": 498, "y": 114, "a": "c", "runs": [{ "s": "Market", "size": 63, "b": true, "f": "#10263a" }, { "s": "PASS", "size": 63, "b": true, "f": "#ee5705" }], "it": true }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M300 150Q488 110 691 136Q479 131 300 150Z", "f": "#828282" }, { "k": "t", "x": 499, "y": 198, "a": "c", "runs": [{ "s": "Go beyond the window sticker.", "size": 27, "b": true, "f": "#10263a" }], "it": true }, { "k": "t", "x": 500, "y": 254, "a": "c", "runs": [{ "s": "Powered by ", "size": 25, "b": false, "f": "#10263a" }, { "s": "auto", "size": 25, "b": true, "f": "#10263a" }, { "s": "FILM", "size": 25, "b": true, "f": "#ee5705" }] }, { "k": "r", "x": 36, "y": 51, "w": 212, "h": 212, "rx": 5, "f": "#ffffff", "s": "#10263a", "sw": 2 }, { "k": "r", "x": 2, "y": 2, "w": 716, "h": 302, "rx": 11, "f": null, "s": "#10263a", "sw": 4 }], "qr": { "x": 40, "y": 55, "size": 204 }, "slots": [] }, "w-modern-board": { "w": 720, "h": 306, "ops": [{ "k": "r", "x": 0, "y": 0, "w": 720, "h": 306, "rx": 12, "f": "#ffffff" }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M306 4H704Q716 4 716 15V291Q716 302 704 302H239Z", "f": "#10263a" }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M294 4h16l-66 298h-16Z", "f": "#ee5705" }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M715 159v131q0 13-13 13h-98Z", "f": "#173b59" }, { "k": "t", "x": 502, "y": 96, "a": "c", "runs": [{ "s": "Market", "size": 64, "b": true, "f": "#ffffff" }, { "s": "PASS", "size": 64, "b": true, "f": "#ee5705" }], "it": true }, { "k": "t", "x": 500, "y": 152, "a": "c", "runs": [{ "s": "Go beyond the", "size": 38, "b": true, "f": "#ffffff" }], "it": true }, { "k": "t", "x": 500, "y": 193, "a": "c", "runs": [{ "s": "window sticker.", "size": 38, "b": true, "f": "#ffffff" }], "it": true }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M414 220H578", "f": null, "s": "#ee5705", "sw": 4 }, { "k": "t", "x": 495, "y": 264, "a": "c", "runs": [{ "s": "Powered by ", "size": 28, "b": false, "f": "#ffffff" }, { "s": "auto", "size": 28, "b": true, "f": "#ffffff" }, { "s": "FILM", "size": 28, "b": true, "f": "#ee5705" }] }, { "k": "r", "x": 32, "y": 55, "w": 204, "h": 204, "rx": 5, "f": "#ffffff", "s": "#ee5705", "sw": 2 }, { "k": "r", "x": 2, "y": 2, "w": 716, "h": 302, "rx": 11, "f": null, "s": "#10263a", "sw": 4 }], "qr": { "x": 36, "y": 59, "size": 196 }, "slots": [] }, "w-national-board": { "w": 720, "h": 346, "ops": [{ "k": "r", "x": 0, "y": 0, "w": 720, "h": 346, "rx": 12, "f": "#ffffff" }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M4 16Q4 4 16 4H286Q241 36 127 342H16Q4 342 4 331Z", "f": "#ee5705" }, { "k": "p", "tx": 293, "ty": 33, "sc": 4.08, "d": "M0 17Q15 10 31 10Q50 -4 72 7Q85 13 100 17Q82 15 69 11Q48 1 36 10Q57 10 65 14Q31 10 0 17Z", "f": "#ee5705" }, { "k": "t", "x": 497, "y": 160, "a": "c", "runs": [{ "s": "Market", "size": 69, "b": true, "f": "#10263a" }, { "s": "PASS", "size": 69, "b": true, "f": "#ee5705" }], "it": true }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M376 191Q523 157 657 190Q527 172 376 191Z", "f": "#10263a" }, { "k": "t", "x": 478, "y": 235, "a": "c", "runs": [{ "s": "Go beyond the window sticker.", "size": 28, "b": true, "f": "#10263a" }], "it": true }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M244 284H696", "f": null, "s": "#10263a", "sw": 3 }, { "k": "r", "x": 306, "y": 267, "w": 330, "h": 39, "rx": 13, "f": "#10263a" }, { "k": "t", "x": 471, "y": 295, "a": "c", "runs": [{ "s": "Powered by ", "size": 23, "b": false, "f": "#ffffff" }, { "s": "auto", "size": 23, "b": true, "f": "#ffffff" }, { "s": "FILM", "size": 23, "b": true, "f": "#ee5705" }] }, { "k": "r", "x": 26, "y": 61, "w": 206, "h": 206, "rx": 5, "f": "#ffffff", "s": "#10263a", "sw": 2 }, { "k": "r", "x": 2, "y": 2, "w": 716, "h": 342, "rx": 11, "f": null, "s": "#10263a", "sw": 4 }], "qr": { "x": 30, "y": 65, "size": 198 }, "slots": [] }, "w-dealer-board": { "w": 720, "h": 346, "ops": [{ "k": "r", "x": 0, "y": 0, "w": 720, "h": 346, "rx": 12, "f": "#ffffff" }, { "k": "p", "tx": 71, "ty": 17, "sc": 2.13, "d": "M0 17Q15 10 31 10Q50 -4 72 7Q85 13 100 17Q82 15 69 11Q48 1 36 10Q57 10 65 14Q31 10 0 17Z", "f": "#10263a" }, { "k": "t", "x": 177, "y": 82, "a": "c", "runs": [{ "s": "Dealership name", "size": 33, "b": true, "f": "#10263a" }], "it": true, "slot": "dealer" }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M360 17v71M0 106h720", "f": null, "s": "#59636c", "sw": 1.5 }, { "k": "t", "x": 541, "y": 77, "a": "c", "runs": [{ "s": "Market", "size": 52, "b": true, "f": "#10263a" }, { "s": "PASS", "size": 52, "b": true, "f": "#ee5705" }], "it": true }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M715 108v224q0 11-11 11h-83Z", "f": "#e8edf2" }, { "k": "t", "x": 480, "y": 178, "a": "c", "runs": [{ "s": "Go beyond the", "size": 42, "b": true, "f": "#10263a" }], "it": true }, { "k": "t", "x": 480, "y": 221, "a": "c", "runs": [{ "s": "window sticker.", "size": 42, "b": true, "f": "#10263a" }], "it": true }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M324 253H625", "f": null, "s": "#ee5705", "sw": 4 }, { "k": "t", "x": 474, "y": 301, "a": "c", "runs": [{ "s": "Powered by ", "size": 28, "b": false, "f": "#10263a" }, { "s": "auto", "size": 28, "b": true, "f": "#10263a" }, { "s": "FILM", "size": 28, "b": true, "f": "#ee5705" }] }, { "k": "r", "x": 42, "y": 126, "w": 194, "h": 194, "rx": 5, "f": "#ffffff", "s": "#10263a", "sw": 2 }, { "k": "r", "x": 2, "y": 2, "w": 716, "h": 342, "rx": 11, "f": null, "s": "#10263a", "sw": 4 }], "qr": { "x": 46, "y": 130, "size": 186 }, "slots": ["dealer"] }, "w-oem-showcase": { "w": 660, "h": 286, "ops": [{ "k": "r", "x": 0, "y": 0, "w": 660, "h": 286, "rx": 17, "f": "#ffffff" }, { "k": "r", "x": 0, "y": 0, "w": 660, "h": 96, "rx": 14, "f": "#10263a" }, { "k": "t", "x": 232, "y": 70, "a": "c", "runs": [{ "s": "Market", "size": 57, "b": true, "f": "#ffffff" }, { "s": "PASS", "size": 57, "b": true, "f": "#ee5705" }], "it": true }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M465 38v-11h11 M614 27h11v11 M465 176v11h11 M614 187h11v-11", "f": null, "s": "#ee5705", "sw": 2.5 }, { "k": "t", "x": 182, "y": 155, "a": "c", "runs": [{ "s": "Go beyond the", "size": 31, "b": true, "f": "#10263a" }], "it": true }, { "k": "t", "x": 182, "y": 190, "a": "c", "runs": [{ "s": "window sticker.", "size": 31, "b": true, "f": "#10263a" }], "it": true }, { "k": "t", "x": 305, "y": 248, "a": "c", "runs": [{ "s": "Powered by ", "size": 22, "b": false, "f": "#10263a" }, { "s": "auto", "size": 22, "b": true, "f": "#10263a" }, { "s": "FILM", "size": 22, "b": true, "f": "#ee5705" }] }, { "k": "r", "x": 2, "y": 2, "w": 656, "h": 282, "rx": 15, "f": null, "s": "#10263a", "sw": 4 }], "qr": { "x": 470, "y": 32, "size": 150 }, "slots": [] }, "w-modern-showcase": { "w": 660, "h": 286, "ops": [{ "k": "r", "x": 0, "y": 0, "w": 660, "h": 286, "rx": 17, "f": "#ffffff" }, { "k": "r", "x": 0, "y": 0, "w": 660, "h": 96, "rx": 14, "f": "#10263a" }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M0 0h85L0 91z", "f": "#ee5705" }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M0 41L46 0h12L0 58z", "f": "#ffffff" }, { "k": "t", "x": 232, "y": 62, "a": "c", "runs": [{ "s": "Market", "size": 57, "b": true, "f": "#ffffff" }, { "s": "PASS", "size": 57, "b": true, "f": "#ee5705" }], "it": true }, { "k": "t", "x": 233, "y": 87, "a": "c", "runs": [{ "s": "YOUR DIGITAL VEHICLE GUIDE", "size": 17, "b": true, "f": "#ffffff" }] }, { "k": "p", "tx": 51.394, "ty": 113, "sc": 1.1, "d": "M3 15v-3l2-2 2-5h10l2 5 2 2v3H3zm2-5h14M5 15v3m14-3v3M7 13h1m8 0h1", "f": null, "s": "#10263a", "sw": 1.98 }, { "k": "t", "x": 64.594, "y": 159.2, "a": "c", "runs": [{ "s": "Details", "size": 14.85, "b": true, "f": "#10263a" }] }, { "k": "p", "tx": 156.581, "ty": 113, "sc": 1.1, "d": "M3 20h18M5 16v-4m5 4V9m5 7V6m5 10V3M4 8l5-3 4 1 7-4", "f": null, "s": "#10263a", "sw": 1.98 }, { "k": "t", "x": 169.781, "y": 159.2, "a": "c", "runs": [{ "s": "Value", "size": 14.85, "b": true, "f": "#10263a" }] }, { "k": "p", "tx": 261.769, "ty": 113, "sc": 1.1, "d": "M6 3h12v18H6zM8 6h8v4H8zm1 7h1m4 0h1m-6 4h1m4 0h1", "f": null, "s": "#10263a", "sw": 1.98 }, { "k": "t", "x": 274.969, "y": 159.2, "a": "c", "runs": [{ "s": "Payments", "size": 14.85, "b": true, "f": "#10263a" }] }, { "k": "p", "tx": 366.956, "ty": 113, "sc": 1.1, "d": "M3 6h18v15H3zM7 3v5m10-5v5M3 10h18m-13 5h2m4 0h2", "f": null, "s": "#10263a", "sw": 1.98 }, { "k": "t", "x": 380.156, "y": 159.2, "a": "c", "runs": [{ "s": "Schedule", "size": 14.85, "b": true, "f": "#10263a" }] }, { "k": "r", "x": 0, "y": 241, "w": 660, "h": 45, "rx": 8, "f": "#081a2a" }, { "k": "t", "x": 330, "y": 271, "a": "c", "runs": [{ "s": "Powered by ", "size": 21, "b": false, "f": "#ffffff" }, { "s": "auto", "size": 21, "b": true, "f": "#ffffff" }, { "s": "FILM", "size": 21, "b": true, "f": "#ee5705" }] }, { "k": "r", "x": 2, "y": 2, "w": 656, "h": 282, "rx": 15, "f": null, "s": "#10263a", "sw": 4 }], "qr": { "x": 470, "y": 32, "size": 150 }, "slots": [] }, "w-national-showcase": { "w": 660, "h": 286, "ops": [{ "k": "r", "x": 0, "y": 0, "w": 660, "h": 286, "rx": 17, "f": "#081a2a" }, { "k": "p", "tx": 74, "ty": 16, "sc": 3.12, "d": "M0 17Q15 10 31 10Q50 -4 72 7Q85 13 100 17Q82 15 69 11Q48 1 36 10Q57 10 65 14Q31 10 0 17Z", "f": "#a4d7eb" }, { "k": "t", "x": 242, "y": 124, "a": "c", "runs": [{ "s": "Market", "size": 58, "b": true, "f": "#ffffff" }, { "s": "PASS", "size": 58, "b": true, "f": "#ee5705" }], "it": true }, { "k": "t", "x": 242, "y": 154, "a": "c", "runs": [{ "s": "COMPLETE VEHICLE INTELLIGENCE", "size": 18, "b": true, "f": "#ffffff" }] }, { "k": "p", "tx": 42, "ty": 196, "sc": 0.875, "d": "m4 12 5 5L20 6", "f": null, "s": "#ee5705", "sw": 1.575 }, { "k": "t", "x": 101, "y": 213, "a": "c", "runs": [{ "s": "Compare", "size": 21, "b": true, "f": "#ffffff" }] }, { "k": "p", "tx": 183, "ty": 196, "sc": 0.875, "d": "m4 12 5 5L20 6", "f": null, "s": "#ee5705", "sw": 1.575 }, { "k": "t", "x": 242, "y": 213, "a": "c", "runs": [{ "s": "Value", "size": 21, "b": true, "f": "#ffffff" }] }, { "k": "p", "tx": 321, "ty": 196, "sc": 0.875, "d": "m4 12 5 5L20 6", "f": null, "s": "#ee5705", "sw": 1.575 }, { "k": "t", "x": 380, "y": 213, "a": "c", "runs": [{ "s": "Finance", "size": 21, "b": true, "f": "#ffffff" }] }, { "k": "p", "tx": 484, "ty": 196, "sc": 0.875, "d": "m4 12 5 5L20 6", "f": null, "s": "#ee5705", "sw": 1.575 }, { "k": "t", "x": 543, "y": 213, "a": "c", "runs": [{ "s": "Schedule", "size": 21, "b": true, "f": "#ffffff" }] }, { "k": "t", "x": 330, "y": 267, "a": "c", "runs": [{ "s": "Powered by ", "size": 20, "b": false, "f": "#ffffff" }, { "s": "auto", "size": 20, "b": true, "f": "#ffffff" }, { "s": "FILM", "size": 20, "b": true, "f": "#ee5705" }] }, { "k": "r", "x": 2, "y": 2, "w": 656, "h": 282, "rx": 15, "f": null, "s": "#10263a", "sw": 4 }], "qr": { "x": 470, "y": 32, "size": 150 }, "slots": [] }, "w-minimal-showcase": { "w": 660, "h": 286, "ops": [{ "k": "r", "x": 0, "y": 0, "w": 660, "h": 286, "rx": 17, "f": "#ffffff" }, { "k": "t", "x": 225, "y": 106, "a": "c", "runs": [{ "s": "Market", "size": 57, "b": true, "f": "#10263a" }, { "s": "PASS", "size": 57, "b": true, "f": "#ee5705" }], "it": true }, { "k": "t", "x": 226, "y": 142, "a": "c", "runs": [{ "s": "by autoFILM", "size": 23, "b": true, "f": "#10263a" }] }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M440 34v132", "f": null, "s": "#59636c", "sw": 2 }, { "k": "t", "x": 330, "y": 216, "a": "c", "runs": [{ "s": "Scan to explore this vehicle.", "size": 27, "b": true, "f": "#10263a" }] }, { "k": "t", "x": 330, "y": 251, "a": "c", "runs": [{ "s": "Details  \u00B7  Market Value  \u00B7  Payments  \u00B7  Schedule", "size": 20, "b": false, "f": "#10263a" }] }, { "k": "r", "x": 2, "y": 2, "w": 656, "h": 282, "rx": 15, "f": null, "s": "#10263a", "sw": 4 }], "qr": { "x": 470, "y": 32, "size": 150 }, "slots": [] }, "w-oem-compact": { "w": 405, "h": 114, "ops": [{ "k": "r", "x": 0, "y": 0, "w": 405, "h": 114, "rx": 8, "f": "#ffffff" }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M5 18L22 8H289L276 101H14L5 92Z", "f": "#10263a" }, { "k": "t", "x": 145, "y": 61, "a": "c", "runs": [{ "s": "Market", "size": 38, "b": true, "f": "#ffffff" }, { "s": "PASS", "size": 38, "b": true, "f": "#ee5705" }], "it": true }], "qr": { "x": 303, "y": 9, "size": 96 }, "slots": [] }, "w-modern-compact": { "w": 405, "h": 114, "ops": [{ "k": "r", "x": 0, "y": 0, "w": 405, "h": 114, "rx": 8, "f": "#ffffff" }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M5 18L22 8H289L276 101H14L5 92Z", "f": "#10263a" }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M5 8h37L5 51zM8 61L55 8h12L8 80z", "f": "#ee5705" }, { "k": "t", "x": 145, "y": 61, "a": "c", "runs": [{ "s": "Market", "size": 38, "b": true, "f": "#ffffff" }, { "s": "PASS", "size": 38, "b": true, "f": "#ee5705" }], "it": true }, { "k": "t", "x": 148, "y": 82, "a": "c", "runs": [{ "s": "YOUR DIGITAL VEHICLE GUIDE", "size": 12, "b": true, "f": "#ffffff" }] }], "qr": { "x": 303, "y": 9, "size": 96 }, "slots": [] }, "w-national-compact": { "w": 405, "h": 114, "ops": [{ "k": "r", "x": 0, "y": 0, "w": 405, "h": 114, "rx": 8, "f": "#ffffff" }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M5 18L22 8H289L276 101H14L5 92Z", "f": "#10263a" }, { "k": "p", "tx": 77, "ty": 15, "sc": 1.37, "d": "M0 17Q15 10 31 10Q50 -4 72 7Q85 13 100 17Q82 15 69 11Q48 1 36 10Q57 10 65 14Q31 10 0 17Z", "f": "#a4d7eb" }, { "k": "t", "x": 145, "y": 67, "a": "c", "runs": [{ "s": "Market", "size": 38, "b": true, "f": "#ffffff" }, { "s": "PASS", "size": 38, "b": true, "f": "#ee5705" }], "it": true }], "qr": { "x": 303, "y": 9, "size": 96 }, "slots": [] }, "w-minimal-compact": { "w": 405, "h": 114, "ops": [{ "k": "r", "x": 0, "y": 0, "w": 405, "h": 114, "rx": 8, "f": "#ffffff" }, { "k": "r", "x": 3, "y": 8, "w": 286, "h": 98, "rx": 18, "f": "#ffffff", "s": "#10263a", "sw": 2 }, { "k": "t", "x": 146, "y": 54, "a": "c", "runs": [{ "s": "Market", "size": 39, "b": true, "f": "#10263a" }, { "s": "PASS", "size": 39, "b": true, "f": "#ee5705" }], "it": true }, { "k": "t", "x": 146, "y": 78, "a": "c", "runs": [{ "s": "by autoFILM", "size": 15, "b": true, "f": "#10263a" }] }], "qr": { "x": 303, "y": 9, "size": 96 }, "slots": [] }, "v-oem-proof": { "w": 240, "h": 306, "ops": [{ "k": "r", "x": 0, "y": 0, "w": 240, "h": 306, "rx": 11, "f": "#ffffff" }, { "k": "r", "x": 1, "y": 0, "w": 238, "h": 53, "rx": 8, "f": "#10263a" }, { "k": "t", "x": 120, "y": 36, "a": "c", "runs": [{ "s": "Market", "size": 34, "b": true, "f": "#ffffff" }, { "s": "PASS", "size": 34, "b": true, "f": "#ee5705" }], "it": true }, { "k": "t", "x": 120, "y": 78, "a": "c", "runs": [{ "s": "Go beyond the", "size": 17, "b": true, "f": "#10263a" }], "it": true }, { "k": "t", "x": 120, "y": 98, "a": "c", "runs": [{ "s": "window sticker.", "size": 17, "b": true, "f": "#10263a" }], "it": true }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M61.0 118v-11h11 M168.0 107h11v11 M61.0 214v11h11 M168.0 225h11v-11", "f": null, "s": "#ee5705", "sw": 2.5 }, { "k": "t", "x": 120, "y": 247, "a": "c", "runs": [{ "s": "Scan for vehicle details", "size": 13, "b": true, "f": "#10263a" }] }, { "k": "r", "x": 0, "y": 278, "w": 240, "h": 28, "rx": 6, "f": "#081a2a" }, { "k": "t", "x": 120, "y": 296, "a": "c", "runs": [{ "s": "Powered by ", "size": 11, "b": false, "f": "#ffffff" }, { "s": "auto", "size": 11, "b": true, "f": "#ffffff" }, { "s": "FILM", "size": 11, "b": true, "f": "#ee5705" }] }, { "k": "r", "x": 1, "y": 1, "w": 238, "h": 304, "rx": 10, "f": null, "s": "#10263a", "sw": 2 }], "qr": { "x": 66, "y": 112, "size": 108 }, "slots": [] }, "v-modern-proof": { "w": 240, "h": 306, "ops": [{ "k": "r", "x": 0, "y": 0, "w": 240, "h": 306, "rx": 11, "f": "#ffffff" }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M0 9Q0 0 10 0H230Q240 0 240 10V83Q120.0 58 0 96Z", "f": "#10263a" }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M0 0h38L0 50z", "f": "#ee5705" }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M0 18L15 0h7L0 29z", "f": "#ffffff" }, { "k": "t", "x": 120, "y": 41, "a": "c", "runs": [{ "s": "Market", "size": 33, "b": true, "f": "#ffffff" }, { "s": "PASS", "size": 33, "b": true, "f": "#ee5705" }] }, { "k": "t", "x": 120, "y": 60, "a": "c", "runs": [{ "s": "YOUR DIGITAL VEHICLE GUIDE", "size": 10, "b": true, "f": "#ffffff" }] }, { "k": "p", "tx": 34, "ty": 237, "sc": 0.667, "d": "M3 15v-3l2-2 2-5h10l2 5 2 2v3H3zm2-5h14M5 15v3m14-3v3M7 13h1m8 0h1", "f": null, "s": "#10263a", "sw": 1.2 }, { "k": "t", "x": 42, "y": 265, "a": "c", "runs": [{ "s": "Details", "size": 9, "b": true, "f": "#10263a" }] }, { "k": "p", "tx": 86, "ty": 237, "sc": 0.667, "d": "M3 20h18M5 16v-4m5 4V9m5 7V6m5 10V3M4 8l5-3 4 1 7-4", "f": null, "s": "#10263a", "sw": 1.2 }, { "k": "t", "x": 94, "y": 265, "a": "c", "runs": [{ "s": "Value", "size": 9, "b": true, "f": "#10263a" }] }, { "k": "p", "tx": 138, "ty": 237, "sc": 0.667, "d": "M6 3h12v18H6zM8 6h8v4H8zm1 7h1m4 0h1m-6 4h1m4 0h1", "f": null, "s": "#10263a", "sw": 1.2 }, { "k": "t", "x": 146, "y": 265, "a": "c", "runs": [{ "s": "Payments", "size": 9, "b": true, "f": "#10263a" }] }, { "k": "p", "tx": 190, "ty": 237, "sc": 0.667, "d": "M3 6h18v15H3zM7 3v5m10-5v5M3 10h18m-13 5h2m4 0h2", "f": null, "s": "#10263a", "sw": 1.2 }, { "k": "t", "x": 198, "y": 265, "a": "c", "runs": [{ "s": "Schedule", "size": 9, "b": true, "f": "#10263a" }] }, { "k": "r", "x": 0, "y": 278, "w": 240, "h": 28, "rx": 6, "f": "#081a2a" }, { "k": "t", "x": 120, "y": 296, "a": "c", "runs": [{ "s": "Powered by ", "size": 11, "b": false, "f": "#ffffff" }, { "s": "auto", "size": 11, "b": true, "f": "#ffffff" }, { "s": "FILM", "size": 11, "b": true, "f": "#ee5705" }] }, { "k": "r", "x": 1, "y": 1, "w": 238, "h": 304, "rx": 10, "f": null, "s": "#10263a", "sw": 2 }], "qr": { "x": 66, "y": 99, "size": 108 }, "slots": [] }, "v-national-proof": { "w": 240, "h": 306, "ops": [{ "k": "r", "x": 0, "y": 0, "w": 240, "h": 306, "rx": 11, "f": "#081a2a" }, { "k": "p", "tx": 56, "ty": 7, "sc": 1.28, "d": "M0 17Q15 10 31 10Q50 -4 72 7Q85 13 100 17Q82 15 69 11Q48 1 36 10Q57 10 65 14Q31 10 0 17Z", "f": "#a4d7eb" }, { "k": "t", "x": 120, "y": 53, "a": "c", "runs": [{ "s": "Market", "size": 34, "b": true, "f": "#ffffff" }, { "s": "PASS", "size": 34, "b": true, "f": "#ee5705" }] }, { "k": "t", "x": 120, "y": 70, "a": "c", "runs": [{ "s": "COMPLETE VEHICLE INTELLIGENCE", "size": 10, "b": true, "f": "#ffffff" }] }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M61.0 98v-11h11 M168.0 87h11v11 M61.0 194v11h11 M168.0 205h11v-11", "f": null, "s": "#ee5705", "sw": 2.5 }, { "k": "p", "tx": 34, "ty": 237, "sc": 0.667, "d": "M3 15v-3l2-2 2-5h10l2 5 2 2v3H3zm2-5h14M5 15v3m14-3v3M7 13h1m8 0h1", "f": null, "s": "#ee5705", "sw": 1.2 }, { "k": "t", "x": 42, "y": 265, "a": "c", "runs": [{ "s": "Details", "size": 9, "b": true, "f": "#ffffff" }] }, { "k": "p", "tx": 86, "ty": 237, "sc": 0.667, "d": "M3 20h18M5 16v-4m5 4V9m5 7V6m5 10V3M4 8l5-3 4 1 7-4", "f": null, "s": "#ee5705", "sw": 1.2 }, { "k": "t", "x": 94, "y": 265, "a": "c", "runs": [{ "s": "Value", "size": 9, "b": true, "f": "#ffffff" }] }, { "k": "p", "tx": 138, "ty": 237, "sc": 0.667, "d": "M6 3h12v18H6zM8 6h8v4H8zm1 7h1m4 0h1m-6 4h1m4 0h1", "f": null, "s": "#ee5705", "sw": 1.2 }, { "k": "t", "x": 146, "y": 265, "a": "c", "runs": [{ "s": "Payments", "size": 9, "b": true, "f": "#ffffff" }] }, { "k": "p", "tx": 190, "ty": 237, "sc": 0.667, "d": "M3 6h18v15H3zM7 3v5m10-5v5M3 10h18m-13 5h2m4 0h2", "f": null, "s": "#ee5705", "sw": 1.2 }, { "k": "t", "x": 198, "y": 265, "a": "c", "runs": [{ "s": "Schedule", "size": 9, "b": true, "f": "#ffffff" }] }, { "k": "r", "x": 0, "y": 278, "w": 240, "h": 28, "rx": 6, "f": "#081a2a" }, { "k": "t", "x": 120, "y": 296, "a": "c", "runs": [{ "s": "Powered by ", "size": 11, "b": false, "f": "#ffffff" }, { "s": "auto", "size": 11, "b": true, "f": "#ffffff" }, { "s": "FILM", "size": 11, "b": true, "f": "#ee5705" }] }, { "k": "r", "x": 1, "y": 1, "w": 238, "h": 304, "rx": 10, "f": null, "s": "#10263a", "sw": 2 }], "qr": { "x": 66, "y": 92, "size": 108 }, "slots": [] }, "v-minimal-proof": { "w": 240, "h": 306, "ops": [{ "k": "r", "x": 0, "y": 0, "w": 240, "h": 306, "rx": 11, "f": "#ffffff" }, { "k": "t", "x": 120, "y": 50, "a": "c", "runs": [{ "s": "Market", "size": 32, "b": true, "f": "#10263a" }, { "s": "PASS", "size": 32, "b": true, "f": "#ee5705" }] }, { "k": "t", "x": 120, "y": 69, "a": "c", "runs": [{ "s": "by autoFILM", "size": 13, "b": true, "f": "#10263a" }] }, { "k": "t", "x": 120, "y": 247, "a": "c", "runs": [{ "s": "Scan to explore this vehicle.", "size": 14, "b": true, "f": "#10263a" }] }, { "k": "t", "x": 120, "y": 264, "a": "c", "runs": [{ "s": "Details  \u00B7  Market value  \u00B7  Payments", "size": 10, "b": false, "f": "#10263a" }] }, { "k": "r", "x": 1, "y": 1, "w": 238, "h": 304, "rx": 10, "f": null, "s": "#10263a", "sw": 2 }], "qr": { "x": 66, "y": 92, "size": 108 }, "slots": [] }, "s-oem": { "w": 280, "h": 280, "ops": [{ "k": "r", "x": 0, "y": 0, "w": 280, "h": 280, "rx": 11, "f": "#ffffff" }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M123.0 24q17-19 34 0q-5 7-13 8l-4-13l-4 13q-8-1-13-8Z", "f": "#10263a" }, { "k": "t", "x": 140, "y": 46, "a": "c", "runs": [{ "s": "MANUFACTURER", "size": 12, "b": true, "f": "#10263a" }], "slot": "manufacturer" }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M15 56H265", "f": null, "s": "#59636c", "sw": 1 }, { "k": "t", "x": 140, "y": 83, "a": "c", "runs": [{ "s": "Market", "size": 27, "b": true, "f": "#10263a" }, { "s": "PASS", "size": 27, "b": true, "f": "#ee5705" }] }, { "k": "t", "x": 140, "y": 221, "a": "c", "runs": [{ "s": "Explore this vehicle", "size": 14, "b": true, "f": "#10263a" }] }, { "k": "t", "x": 140, "y": 238, "a": "c", "runs": [{ "s": "Details  \u00B7  Market value  \u00B7  Payments", "size": 10, "b": false, "f": "#10263a" }] }, { "k": "r", "x": 0, "y": 252, "w": 280, "h": 28, "rx": 6, "f": "#081a2a" }, { "k": "t", "x": 140, "y": 270, "a": "c", "runs": [{ "s": "Powered by ", "size": 11, "b": false, "f": "#ffffff" }, { "s": "auto", "size": 11, "b": true, "f": "#ffffff" }, { "s": "FILM", "size": 11, "b": true, "f": "#ee5705" }] }, { "k": "r", "x": 1, "y": 1, "w": 278, "h": 278, "rx": 10, "f": null, "s": "#10263a", "sw": 2 }], "qr": { "x": 88.5, "y": 92, "size": 103 }, "slots": ["manufacturer"] }, "s-modern": { "w": 280, "h": 280, "ops": [{ "k": "r", "x": 0, "y": 0, "w": 280, "h": 280, "rx": 11, "f": "#ffffff" }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M0 9Q0 0 10 0H270Q280 0 280 10V83Q140.0 58 0 96Z", "f": "#10263a" }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M0 91Q135.0 56 280 82Q140.0 61 0 106Z", "f": "#ee5705" }, { "k": "t", "x": 140, "y": 41, "a": "c", "runs": [{ "s": "Market", "size": 33, "b": true, "f": "#ffffff" }, { "s": "PASS", "size": 33, "b": true, "f": "#ee5705" }] }, { "k": "t", "x": 140, "y": 60, "a": "c", "runs": [{ "s": "POWERED BY autoFILM", "size": 10, "b": true, "f": "#ffffff" }] }, { "k": "t", "x": 140, "y": 221, "a": "c", "runs": [{ "s": "Go beyond the window sticker.", "size": 14, "b": true, "f": "#10263a" }] }, { "k": "t", "x": 140, "y": 238, "a": "c", "runs": [{ "s": "Details  \u00B7  Market value  \u00B7  Payments", "size": 10, "b": false, "f": "#10263a" }] }, { "k": "t", "x": 140, "y": 268, "a": "c", "runs": [{ "s": "Powered by ", "size": 11, "b": false, "f": "#10263a" }, { "s": "auto", "size": 11, "b": true, "f": "#10263a" }, { "s": "FILM", "size": 11, "b": true, "f": "#ee5705" }] }, { "k": "r", "x": 1, "y": 1, "w": 278, "h": 278, "rx": 10, "f": null, "s": "#10263a", "sw": 2 }], "qr": { "x": 88.5, "y": 99, "size": 103 }, "slots": [] }, "s-national": { "w": 280, "h": 280, "ops": [{ "k": "r", "x": 0, "y": 0, "w": 280, "h": 280, "rx": 11, "f": "#081a2a" }, { "k": "p", "tx": 76, "ty": 7, "sc": 1.28, "d": "M0 17Q15 10 31 10Q50 -4 72 7Q85 13 100 17Q82 15 69 11Q48 1 36 10Q57 10 65 14Q31 10 0 17Z", "f": "#a4d7eb" }, { "k": "t", "x": 140, "y": 53, "a": "c", "runs": [{ "s": "Market", "size": 34, "b": true, "f": "#ffffff" }, { "s": "PASS", "size": 34, "b": true, "f": "#ee5705" }] }, { "k": "t", "x": 140, "y": 70, "a": "c", "runs": [{ "s": "COMPLETE VEHICLE INTELLIGENCE", "size": 10, "b": true, "f": "#ffffff" }] }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M83.5 98v-11h11 M185.5 87h11v11 M83.5 189v11h11 M185.5 200h11v-11", "f": null, "s": "#ee5705", "sw": 2.5 }, { "k": "p", "tx": 39, "ty": 211, "sc": 0.667, "d": "M3 15v-3l2-2 2-5h10l2 5 2 2v3H3zm2-5h14M5 15v3m14-3v3M7 13h1m8 0h1", "f": null, "s": "#ee5705", "sw": 1.2 }, { "k": "t", "x": 47, "y": 239, "a": "c", "runs": [{ "s": "Details", "size": 9, "b": true, "f": "#ffffff" }] }, { "k": "p", "tx": 101, "ty": 211, "sc": 0.667, "d": "M3 20h18M5 16v-4m5 4V9m5 7V6m5 10V3M4 8l5-3 4 1 7-4", "f": null, "s": "#ee5705", "sw": 1.2 }, { "k": "t", "x": 109, "y": 239, "a": "c", "runs": [{ "s": "Value", "size": 9, "b": true, "f": "#ffffff" }] }, { "k": "p", "tx": 163, "ty": 211, "sc": 0.667, "d": "M6 3h12v18H6zM8 6h8v4H8zm1 7h1m4 0h1m-6 4h1m4 0h1", "f": null, "s": "#ee5705", "sw": 1.2 }, { "k": "t", "x": 171, "y": 239, "a": "c", "runs": [{ "s": "Payments", "size": 9, "b": true, "f": "#ffffff" }] }, { "k": "p", "tx": 225, "ty": 211, "sc": 0.667, "d": "M3 6h18v15H3zM7 3v5m10-5v5M3 10h18m-13 5h2m4 0h2", "f": null, "s": "#ee5705", "sw": 1.2 }, { "k": "t", "x": 233, "y": 239, "a": "c", "runs": [{ "s": "Schedule", "size": 9, "b": true, "f": "#ffffff" }] }, { "k": "r", "x": 0, "y": 252, "w": 280, "h": 28, "rx": 6, "f": "#081a2a" }, { "k": "t", "x": 140, "y": 270, "a": "c", "runs": [{ "s": "Powered by ", "size": 11, "b": false, "f": "#ffffff" }, { "s": "auto", "size": 11, "b": true, "f": "#ffffff" }, { "s": "FILM", "size": 11, "b": true, "f": "#ee5705" }] }, { "k": "r", "x": 1, "y": 1, "w": 278, "h": 278, "rx": 10, "f": null, "s": "#10263a", "sw": 2 }], "qr": { "x": 88.5, "y": 92, "size": 103 }, "slots": [] }, "s-dealer": { "w": 280, "h": 280, "ops": [{ "k": "r", "x": 0, "y": 0, "w": 280, "h": 280, "rx": 11, "f": "#ffffff" }, { "k": "p", "tx": 91, "ty": 9, "sc": 0.98, "d": "M0 17Q15 10 31 10Q50 -4 72 7Q85 13 100 17Q82 15 69 11Q48 1 36 10Q57 10 65 14Q31 10 0 17Z", "f": "#ee5705" }, { "k": "t", "x": 140, "y": 43, "a": "c", "runs": [{ "s": "Dealership name", "size": 19, "b": true, "f": "#10263a" }], "slot": "dealer" }, { "k": "p", "tx": 0, "ty": 0, "sc": 1, "d": "M15 56H265", "f": null, "s": "#59636c", "sw": 1 }, { "k": "t", "x": 140, "y": 83, "a": "c", "runs": [{ "s": "Market", "size": 27, "b": true, "f": "#10263a" }, { "s": "PASS", "size": 27, "b": true, "f": "#ee5705" }] }, { "k": "t", "x": 140, "y": 221, "a": "c", "runs": [{ "s": "Your vehicle, your way.", "size": 14, "b": true, "f": "#10263a" }], "it": true }, { "k": "t", "x": 140, "y": 238, "a": "c", "runs": [{ "s": "Details  \u00B7  Market value  \u00B7  Payments", "size": 10, "b": false, "f": "#10263a" }] }, { "k": "r", "x": 0, "y": 252, "w": 280, "h": 28, "rx": 6, "f": "#081a2a" }, { "k": "t", "x": 140, "y": 270, "a": "c", "runs": [{ "s": "Powered by ", "size": 11, "b": false, "f": "#ffffff" }, { "s": "auto", "size": 11, "b": true, "f": "#ffffff" }, { "s": "FILM", "size": 11, "b": true, "f": "#ee5705" }] }, { "k": "r", "x": 1, "y": 1, "w": 278, "h": 278, "rx": 10, "f": null, "s": "#10263a", "sw": 2 }], "qr": { "x": 88.5, "y": 92, "size": 103 }, "slots": ["dealer"] }, "s-minimal": { "w": 280, "h": 280, "ops": [{ "k": "r", "x": 0, "y": 0, "w": 280, "h": 280, "rx": 11, "f": "#ffffff" }, { "k": "t", "x": 140, "y": 50, "a": "c", "runs": [{ "s": "Market", "size": 32, "b": true, "f": "#10263a" }, { "s": "PASS", "size": 32, "b": true, "f": "#ee5705" }] }, { "k": "t", "x": 140, "y": 69, "a": "c", "runs": [{ "s": "by autoFILM", "size": 13, "b": true, "f": "#10263a" }] }, { "k": "t", "x": 140, "y": 221, "a": "c", "runs": [{ "s": "Scan to explore this vehicle.", "size": 14, "b": true, "f": "#10263a" }] }, { "k": "t", "x": 140, "y": 238, "a": "c", "runs": [{ "s": "Details  \u00B7  Market value  \u00B7  Payments", "size": 10, "b": false, "f": "#10263a" }] }, { "k": "r", "x": 1, "y": 1, "w": 278, "h": 278, "rx": 10, "f": null, "s": "#10263a", "sw": 2 }], "qr": { "x": 88.5, "y": 92, "size": 103 }, "slots": [] } };
