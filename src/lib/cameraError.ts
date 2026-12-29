export interface CameraErrorCopy {
  reason: string;
  help: string | null;
}

const PERMISSION_HELP =
  'On iPhone: tap the "aA" icon in the address bar, then Website Settings, and allow Camera. On a computer: click the camera icon in the address bar and allow it for autolabels.io.';

// getUserMedia failures are DOMExceptions whose message is browser jargon
// ("Requested device not found"); the name says what the person can do.
export function cameraErrorCopy(err: unknown): CameraErrorCopy {
  const name = err && typeof err === "object" && "name" in err ? String((err as { name?: unknown }).name) : "";
  switch (name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
    case "SecurityError":
      return { reason: "Camera access is turned off for this site.", help: PERMISSION_HELP };
    case "NotFoundError":
    case "DevicesNotFoundError":
    case "OverconstrainedError":
      return { reason: "No camera was found on this device.", help: "Type the VIN below instead." };
    case "NotReadableError":
    case "TrackStartError":
      return { reason: "Another app is using the camera.", help: "Close it and try again, or type the VIN below." };
    default:
      return { reason: "The camera couldn't start.", help: PERMISSION_HELP };
  }
}
