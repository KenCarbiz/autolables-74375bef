// Metadata only, mirrored from the private artwork policy for admin planning.
// This is not the production renderer or evidence of an uploaded or approved asset.
export const NATIVE_SCREEN_PROFILE_PIN = {
  "repository": "KenCarbiz/marketpass-artwork",
  "commit": "dcc9346fb4623be8cae000171e11a31a6a83384e",
  "path": "manifests/native-screen-profiles-v1.json",
  "gitBlob": "633a177b39feaa5330e3bc1b0ebe74b70ea75161",
  "revision": "2026-12-11-r1"
} as const;
export const NATIVE_SCREEN_PROFILES = [
  {
    "id": "mp-layered-desktop",
    "family": "marketpass-signature",
    "device": "desktop/tablet scene renderer",
    "width": 1920,
    "height": 1280,
    "rendererStatus": "existing-3x2-renderer; new master target"
  },
  {
    "id": "mp-ref02-desktop",
    "family": "marketpass-signature",
    "device": "laptop/desktop",
    "width": 1920,
    "height": 1080,
    "rendererStatus": "new-renderer-required"
  },
  {
    "id": "mp-ref02-desktop-hidpi",
    "family": "marketpass-signature",
    "device": "high-resolution desktop",
    "width": 2560,
    "height": 1440,
    "rendererStatus": "new-renderer-required"
  },
  {
    "id": "mp-ref02-tablet",
    "family": "marketpass-signature",
    "device": "tablet portrait/compact landscape",
    "width": 1600,
    "height": 1200,
    "rendererStatus": "new-renderer-required"
  },
  {
    "id": "mp-ref02-mobile",
    "family": "marketpass-signature",
    "device": "phone/PWA",
    "width": 1280,
    "height": 960,
    "rendererStatus": "new-renderer-required"
  },
  {
    "id": "mp-ref02-ultrawide",
    "family": "marketpass-signature",
    "device": "ultrawide showroom",
    "width": 3440,
    "height": 1440,
    "rendererStatus": "new-renderer-required"
  },
  {
    "id": "inventory-oem-classic-3x2",
    "family": "inventory-oem-classic",
    "device": "website VDP/SRP, desktop inventory",
    "width": 1920,
    "height": 1280,
    "rendererStatus": "native-master-required"
  },
  {
    "id": "inventory-oem-classic-4x3",
    "family": "inventory-oem-classic",
    "device": "compact inventory cards/tablet/phone",
    "width": 1920,
    "height": 1440,
    "rendererStatus": "native-master-required"
  },
  {
    "id": "inventory-oem-classic-square",
    "family": "inventory-oem-classic",
    "device": "square inventory tile only if required by verified surface",
    "width": 1280,
    "height": 1280,
    "rendererStatus": "optional-renderer-verification"
  },
  {
    "id": "inventory-oem-signature-3x2",
    "family": "inventory-oem-signature",
    "device": "website VDP/SRP, desktop inventory",
    "width": 1920,
    "height": 1280,
    "rendererStatus": "native-master-required"
  },
  {
    "id": "inventory-oem-signature-4x3",
    "family": "inventory-oem-signature",
    "device": "compact inventory cards/tablet/phone",
    "width": 1920,
    "height": 1440,
    "rendererStatus": "native-master-required"
  },
  {
    "id": "inventory-oem-signature-square",
    "family": "inventory-oem-signature",
    "device": "square inventory tile only if required by verified surface",
    "width": 1280,
    "height": 1280,
    "rendererStatus": "optional-renderer-verification"
  },
  {
    "id": "cr-desktop-wide",
    "family": "customer-room-signature",
    "device": "wide desktop",
    "width": 1920,
    "height": 382,
    "rendererStatus": "existing-export-dimensions; new native composition required"
  },
  {
    "id": "cr-desktop",
    "family": "customer-room-signature",
    "device": "desktop/laptop",
    "width": 1536,
    "height": 382,
    "rendererStatus": "existing-export-dimensions; new native composition required"
  },
  {
    "id": "cr-tablet",
    "family": "customer-room-signature",
    "device": "tablet",
    "width": 1536,
    "height": 486,
    "rendererStatus": "existing-export-dimensions; new native composition required"
  },
  {
    "id": "cr-mobile",
    "family": "customer-room-signature",
    "device": "phone",
    "width": 780,
    "height": 576,
    "rendererStatus": "existing-export-dimensions; new native composition required"
  },
  {
    "id": "cr-showroom",
    "family": "customer-room-signature",
    "device": "optional ultrawide showroom",
    "width": 3440,
    "height": 1440,
    "rendererStatus": "new-renderer-required"
  }
] as const;
