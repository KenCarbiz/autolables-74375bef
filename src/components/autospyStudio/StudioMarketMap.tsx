import { CompetitorMap } from "@/components/autospy/CompetitorMap";
import { isValidPoint } from "@/lib/autospy/directory";
import { SchematicMap, type MapPoint } from "./SchematicMap";

type StudioMapPoint = MapPoint & { distanceMiles: number };

export function StudioMarketMap({ center, points, radiusMiles, label, variant = "admin", onToggle, sample = true }: {
  center: { lat: number; lng: number; name: string };
  points: StudioMapPoint[];
  radiusMiles: number;
  label: string;
  variant?: "admin" | "editorial";
  onToggle?: (id: string) => void;
  sample?: boolean;
}) {
  const located = points.filter(isValidPoint);
  const fallback = <SchematicMap center={center} points={located} radiusMiles={radiusMiles} label={`Schematic map: ${label}`} variant={variant} onToggle={onToggle} sample={sample} />;
  if (!isValidPoint(center)) return <p className="text-sm">Map unavailable. The target rooftop has no usable coordinates.</p>;

  return (
    <CompetitorMap
      origin={center}
      originName={center.name}
      showRadius
      radiusMiles={radiusMiles}
      label={label}
      fallback={fallback}
      variant={variant}
      dealers={located.map((point) => ({
        id: point.id,
        name: point.name,
        location: { lat: point.lat, lng: point.lng },
        coverage: point.muted ? "pending" : "available",
        distanceMiles: point.distanceMiles,
        number: point.number,
      }))}
      selected={new Set(located.filter((point) => point.selected).map((point) => point.id))}
      focusedId={null}
      onFocus={(id) => onToggle?.(id)}
    />
  );
}
