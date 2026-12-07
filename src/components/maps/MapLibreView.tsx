import React, { useEffect, useRef, useState } from "react";
import { MapPin } from "lucide-react";
import { DEFAULT_CENTER } from "@/config/maps";
import { GOOGLE_MAPS_DARK_STYLES, loadGoogleMapsApi } from "@/config/googleMaps";
import { isValidCoordinate } from "@/utils/geolocation";
import {
  geoJsonGeometryToLatLngPath,
  type LatLngLiteral,
} from "@/utils/mapCoordinates";

export interface MapOrigin {
  lat: number;
  lng: number;
  name?: string;
  infoHtml?: string;
  draggable?: boolean;
  onDragEnd?: (lat: number, lng: number) => void;
}

export interface MapStop {
  id?: string;
  lat: number;
  lng: number;
  label?: string;
  number?: number;
  infoHtml?: string;
  draggable?: boolean;
  onDragEnd?: (lat: number, lng: number) => void;
}

export interface MapDriverPosition {
  lat: number;
  lng: number;
  heading?: number | null;
  label?: string;
  infoHtml?: string;
}

export interface MapExtraMarker {
  id: string;
  lat: number;
  lng: number;
  title?: string;
  color?: string;
  label?: string;
  infoHtml?: string;
  onClick?: () => void;
}

export interface MapLibreViewProps {
  origin?: MapOrigin | null;
  stops?: MapStop[];
  driverPosition?: MapDriverPosition | null;
  extraMarkers?: MapExtraMarker[];
  /** Caminho já em { lat, lng }[] */
  routePath?: LatLngLiteral[];
  /** Geometria GeoJSON ([lng, lat][]) */
  geoJsonRoute?: Array<[number, number]>;
  routeColor?: string;
  routeWeight?: number;
  routeDashed?: boolean;
  darkMode?: boolean;
  mapType?: "roadmap" | "satellite" | "hybrid";
  pitch?: number;
  center?: LatLngLiteral | null;
  zoom?: number;
  autoFitBounds?: boolean;
  fitPadding?: number;
  recenterTrigger?: number;
  onMapClick?: (lat: number, lng: number) => void;
  onUserInteract?: () => void;
  onMapReady?: (map: any) => void;
  className?: string;
}

function buildSvgDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function getGoogleMapTypeId(maps: any, mapType: "roadmap" | "satellite" | "hybrid") {
  if (mapType === "satellite") return maps.MapTypeId.SATELLITE;
  if (mapType === "hybrid") return maps.MapTypeId.HYBRID;
  return maps.MapTypeId.ROADMAP;
}

export const MapLibreView: React.FC<MapLibreViewProps> = ({
  origin,
  stops = [],
  driverPosition,
  extraMarkers = [],
  routePath,
  geoJsonRoute,
  routeColor = "#0ea5e9",
  routeWeight = 5,
  routeDashed = false,
  darkMode = false,
  mapType = "roadmap",
  pitch = 0,
  center,
  zoom = 14.5,
  autoFitBounds = true,
  fitPadding = 60,
  recenterTrigger = 0,
  onMapClick,
  onUserInteract,
  onMapReady,
  className = "w-full h-full",
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<any>(null);
  const mapsApiRef = useRef<any>(null);
  const markersRef = useRef<any[]>([]);
  const polylineRef = useRef<any>(null);
  const infoWindowRef = useRef<any>(null);
  const isProgrammaticMoveRef = useRef(false);

  const onMapClickRef = useRef(onMapClick);
  onMapClickRef.current = onMapClick;
  const onUserInteractRef = useRef(onUserInteract);
  onUserInteractRef.current = onUserInteract;
  const onMapReadyRef = useRef(onMapReady);
  onMapReadyRef.current = onMapReady;

  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);

  const initialCenter =
    center && isValidCoordinate(center.lat, center.lng)
      ? center
      : origin && isValidCoordinate(origin.lat, origin.lng)
      ? { lat: origin.lat, lng: origin.lng }
      : driverPosition && isValidCoordinate(driverPosition.lat, driverPosition.lng)
      ? { lat: driverPosition.lat, lng: driverPosition.lng }
      : DEFAULT_CENTER;

  // Inicializa instância do Google Maps
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    const listeners: any[] = [];

    loadGoogleMapsApi()
      .then((maps) => {
        if (cancelled || !containerRef.current) return;

        mapsApiRef.current = maps;
        const map = new maps.Map(containerRef.current, {
          center: initialCenter,
          zoom,
          mapTypeId: getGoogleMapTypeId(maps, mapType),
          styles: mapType === "roadmap" && darkMode ? GOOGLE_MAPS_DARK_STYLES : undefined,
          tilt: pitch > 0 ? 45 : 0,
          disableDefaultUI: false,
          zoomControl: true,
          mapTypeControl: false,
          streetViewControl: false,
          fullscreenControl: false,
          gestureHandling: "greedy",
        });

        infoWindowRef.current = new maps.InfoWindow();

        listeners.push(
          map.addListener("click", (e: any) => {
            if (e?.latLng) {
              onMapClickRef.current?.(e.latLng.lat(), e.latLng.lng());
            }
          })
        );

        listeners.push(
          map.addListener("dragstart", () => {
            if (!isProgrammaticMoveRef.current) {
              onUserInteractRef.current?.();
            }
          })
        );

        listeners.push(
          map.addListener("zoom_changed", () => {
            if (!isProgrammaticMoveRef.current) {
              onUserInteractRef.current?.();
            }
          })
        );

        mapRef.current = map;
        setMapReady(true);
        setMapError(null);
        onMapReadyRef.current?.(map);
      })
      .catch((err: any) => {
        if (!cancelled) {
          console.error("[GoogleMapView] Erro ao inicializar Google Maps:", err);
          setMapError("Não foi possível carregar o Google Maps.");
        }
      });

    return () => {
      cancelled = true;
      const maps = mapsApiRef.current;
      if (maps?.event) {
        listeners.forEach((l) => maps.event.removeListener(l));
      }
      markersRef.current.forEach((m) => m.setMap(null));
      markersRef.current = [];
      if (polylineRef.current) {
        polylineRef.current.setMap(null);
        polylineRef.current = null;
      }
      mapRef.current = null;
      setMapReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Atualiza tema escuro, tipo de mapa e inclinação (tilt)
  useEffect(() => {
    const map = mapRef.current;
    const maps = mapsApiRef.current;
    if (!map || !maps || !mapReady) return;

    map.setMapTypeId(getGoogleMapTypeId(maps, mapType));
    map.setOptions({
      styles: mapType === "roadmap" && darkMode ? GOOGLE_MAPS_DARK_STYLES : null,
      tilt: pitch > 0 ? 45 : 0,
    });
  }, [darkMode, mapType, pitch, mapReady]);

  // Atualiza marcadores (origem, paradas, motorista, extras)
  useEffect(() => {
    const map = mapRef.current;
    const maps = mapsApiRef.current;
    if (!map || !maps || !mapReady) return;

    markersRef.current.forEach((m) => m.setMap(null));
    markersRef.current = [];

    const openInfo = (marker: any, html?: string) => {
      if (!html || !infoWindowRef.current) return;
      infoWindowRef.current.setContent(html);
      infoWindowRef.current.open({ anchor: marker, map });
    };

    // 1. Origem (Coleta / Loja)
    if (origin && isValidCoordinate(origin.lat, origin.lng)) {
      const originSvg = buildSvgDataUrl(
        `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 36 36">
          <circle cx="18" cy="18" r="14" fill="#10b981" stroke="#ffffff" stroke-width="3"/>
          <circle cx="18" cy="18" r="5" fill="#ffffff"/>
        </svg>`
      );

      const marker = new maps.Marker({
        map,
        position: { lat: origin.lat, lng: origin.lng },
        title: origin.name || "Origem",
        draggable: Boolean(origin.draggable),
        icon: {
          url: originSvg,
          scaledSize: new maps.Size(34, 34),
          anchor: new maps.Point(17, 17),
        },
        zIndex: 20,
      });

      const infoContent =
        origin.infoHtml ||
        (origin.name ? `<div style="font-size:12px;font-weight:600;color:#111">${origin.name}</div>` : "");
      if (infoContent) {
        marker.addListener("click", () => openInfo(marker, infoContent));
      }
      if (origin.draggable && origin.onDragEnd) {
        marker.addListener("dragend", (e: any) => {
          if (e?.latLng) origin.onDragEnd?.(e.latLng.lat(), e.latLng.lng());
        });
      }
      markersRef.current.push(marker);
    }

    // 2. Paradas / Entregas
    stops.forEach((stop, idx) => {
      if (!isValidCoordinate(stop.lat, stop.lng)) return;
      const numLabel = stop.number ?? idx + 1;
      const stopSvg = buildSvgDataUrl(
        `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 36 36">
          <circle cx="18" cy="18" r="14" fill="#ef4444" stroke="#ffffff" stroke-width="3"/>
          <text x="18" y="22" text-anchor="middle" font-family="Arial,sans-serif" font-size="13" font-weight="bold" fill="#ffffff">${numLabel}</text>
        </svg>`
      );

      const marker = new maps.Marker({
        map,
        position: { lat: stop.lat, lng: stop.lng },
        title: stop.label || `Parada ${numLabel}`,
        draggable: Boolean(stop.draggable),
        icon: {
          url: stopSvg,
          scaledSize: new maps.Size(34, 34),
          anchor: new maps.Point(17, 17),
        },
        zIndex: 25,
      });

      const infoContent =
        stop.infoHtml ||
        (stop.label ? `<div style="font-size:12px;font-weight:600;color:#111">${stop.label}</div>` : "");
      if (infoContent) {
        marker.addListener("click", () => openInfo(marker, infoContent));
      }
      if (stop.draggable && stop.onDragEnd) {
        marker.addListener("dragend", (e: any) => {
          if (e?.latLng) stop.onDragEnd?.(e.latLng.lat(), e.latLng.lng());
        });
      }
      markersRef.current.push(marker);
    });

    // 3. Posição do Entregador
    if (driverPosition && isValidCoordinate(driverPosition.lat, driverPosition.lng)) {
      const rotation = typeof driverPosition.heading === "number" ? driverPosition.heading : 0;
      const driverSvg = buildSvgDataUrl(
        `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40">
          <circle cx="20" cy="20" r="16" fill="#0ea5e9" fill-opacity="0.22"/>
          <g transform="rotate(${rotation} 20 20)">
            <polygon points="20,6 30,30 20,25 10,30" fill="#0284c7" stroke="#ffffff" stroke-width="2.5" stroke-linejoin="round"/>
          </g>
        </svg>`
      );

      const marker = new maps.Marker({
        map,
        position: { lat: driverPosition.lat, lng: driverPosition.lng },
        title: driverPosition.label || "Entregador",
        icon: {
          url: driverSvg,
          scaledSize: new maps.Size(40, 40),
          anchor: new maps.Point(20, 20),
        },
        zIndex: 40,
      });

      const infoContent =
        driverPosition.infoHtml ||
        (driverPosition.label
          ? `<div style="font-size:12px;font-weight:600;color:#111">${driverPosition.label}</div>`
          : "");
      if (infoContent) {
        marker.addListener("click", () => openInfo(marker, infoContent));
      }
      markersRef.current.push(marker);
    }

    // 4. Marcadores Extras
    extraMarkers.forEach((extra) => {
      if (!isValidCoordinate(extra.lat, extra.lng)) return;
      const color = extra.color || "#f97316";
      const labelText = extra.label ? extra.label.slice(0, 2).toUpperCase() : "";
      const extraSvg = buildSvgDataUrl(
        `<svg xmlns="http://www.w3.org/2000/svg" width="34" height="34" viewBox="0 0 34 34">
          <circle cx="17" cy="17" r="13" fill="${color}" stroke="#ffffff" stroke-width="2.5"/>
          ${
            labelText
              ? `<text x="17" y="21" text-anchor="middle" font-family="Arial,sans-serif" font-size="11" font-weight="bold" fill="#ffffff">${labelText}</text>`
              : `<circle cx="17" cy="17" r="4.5" fill="#ffffff"/>`
          }
        </svg>`
      );

      const marker = new maps.Marker({
        map,
        position: { lat: extra.lat, lng: extra.lng },
        title: extra.title || extra.label || "",
        icon: {
          url: extraSvg,
          scaledSize: new maps.Size(32, 32),
          anchor: new maps.Point(16, 16),
        },
        zIndex: 15,
      });

      marker.addListener("click", () => {
        extra.onClick?.();
        const infoContent =
          extra.infoHtml ||
          (extra.title ? `<div style="font-size:12px;font-weight:600;color:#111">${extra.title}</div>` : "");
        if (infoContent) openInfo(marker, infoContent);
      });
      markersRef.current.push(marker);
    });
  }, [origin, stops, driverPosition, extraMarkers, mapReady]);

  // Atualiza polilinha da rota
  useEffect(() => {
    const map = mapRef.current;
    const maps = mapsApiRef.current;
    if (!map || !maps || !mapReady) return;

    if (polylineRef.current) {
      polylineRef.current.setMap(null);
      polylineRef.current = null;
    }

    const literalPoints: LatLngLiteral[] =
      routePath && routePath.length >= 2
        ? routePath
        : geoJsonRoute && geoJsonRoute.length >= 2
        ? geoJsonGeometryToLatLngPath(geoJsonRoute)
        : [];

    if (literalPoints.length < 2) return;

    const lineSymbol = {
      path: "M 0,-1 0,1",
      strokeOpacity: 1,
      scale: Math.max(2, routeWeight / 2),
    };

    polylineRef.current = new maps.Polyline({
      map,
      path: literalPoints,
      geodesic: true,
      strokeColor: routeColor,
      strokeOpacity: routeDashed ? 0 : 0.9,
      strokeWeight: routeWeight,
      icons: routeDashed
        ? [
            {
              icon: lineSymbol,
              offset: "0",
              repeat: "14px",
            },
          ]
        : undefined,
      zIndex: 10,
    });
  }, [routePath, geoJsonRoute, routeColor, routeWeight, routeDashed, mapReady]);

  // Ajusta câmera / bounds
  useEffect(() => {
    const map = mapRef.current;
    const maps = mapsApiRef.current;
    if (!map || !maps || !mapReady) return;

    isProgrammaticMoveRef.current = true;

    const points: LatLngLiteral[] = [];
    if (origin && isValidCoordinate(origin.lat, origin.lng)) {
      points.push({ lat: origin.lat, lng: origin.lng });
    }
    stops.forEach((s) => {
      if (isValidCoordinate(s.lat, s.lng)) points.push({ lat: s.lat, lng: s.lng });
    });
    if (driverPosition && isValidCoordinate(driverPosition.lat, driverPosition.lng)) {
      points.push({ lat: driverPosition.lat, lng: driverPosition.lng });
    }
    extraMarkers.forEach((m) => {
      if (isValidCoordinate(m.lat, m.lng)) points.push({ lat: m.lat, lng: m.lng });
    });
    if (routePath && routePath.length >= 2) {
      points.push(...routePath);
    }

    if (autoFitBounds && points.length >= 2) {
      const bounds = new maps.LatLngBounds();
      points.forEach((pt) => bounds.extend(pt));
      map.fitBounds(bounds, fitPadding);
    } else if (center && isValidCoordinate(center.lat, center.lng)) {
      map.panTo({ lat: center.lat, lng: center.lng });
      if (typeof zoom === "number") map.setZoom(zoom);
    } else if (points.length === 1) {
      map.panTo(points[0]);
      if (typeof zoom === "number") map.setZoom(zoom);
    }

    const timer = window.setTimeout(() => {
      isProgrammaticMoveRef.current = false;
    }, 300);
    return () => window.clearTimeout(timer);
  }, [
    origin,
    stops,
    driverPosition,
    extraMarkers,
    routePath,
    center,
    zoom,
    autoFitBounds,
    fitPadding,
    recenterTrigger,
    mapReady,
  ]);

  if (mapError) {
    return (
      <div className={`${className} flex flex-col items-center justify-center bg-muted/40 text-muted-foreground p-4 text-center rounded-xl`}>
        <MapPin className="w-8 h-8 mb-2 opacity-60" />
        <p className="text-xs font-medium">{mapError}</p>
      </div>
    );
  }

  return (
    <div className={`relative ${className}`}>
      <div ref={containerRef} className="w-full h-full" />
      {!mapReady && (
        <div className="absolute inset-0 flex items-center justify-center bg-background/60 backdrop-blur-xs pointer-events-none">
          <div className="text-xs text-muted-foreground font-medium animate-pulse">
            Carregando Google Maps...
          </div>
        </div>
      )}
    </div>
  );
};

export default MapLibreView;
