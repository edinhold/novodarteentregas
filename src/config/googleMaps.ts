/**
 * Configuração e carregador singleton da Google Maps JavaScript API & Geocoding API.
 */

const FALLBACK_GOOGLE_MAPS_API_KEY = "AIzaSyDISt3hHEHO-hHJfmRTxxk5QthrnhoMou4";

export const GOOGLE_MAPS_API_KEY: string =
  (typeof import.meta !== "undefined" &&
    (import.meta.env?.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim()) ||
  FALLBACK_GOOGLE_MAPS_API_KEY;

export const GOOGLE_MAPS_GEOCODE_URL = "https://maps.googleapis.com/maps/api/geocode/json";
export const GOOGLE_MAPS_REQUEST_TIMEOUT_MS = 10_000;

export const GOOGLE_MAPS_DARK_STYLES: Array<{
  elementType?: string;
  featureType?: string;
  stylers: Array<Record<string, unknown>>;
}> = [
  { elementType: "geometry", stylers: [{ color: "#1d222b" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#1d222b" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#8c9bab" }] },
  {
    featureType: "administrative.locality",
    elementType: "labels.text.fill",
    stylers: [{ color: "#d59563" }],
  },
  {
    featureType: "poi",
    elementType: "labels.text.fill",
    stylers: [{ color: "#9ca5b3" }],
  },
  {
    featureType: "poi.park",
    elementType: "geometry",
    stylers: [{ color: "#20342f" }],
  },
  {
    featureType: "road",
    elementType: "geometry",
    stylers: [{ color: "#2c3442" }],
  },
  {
    featureType: "road",
    elementType: "geometry.stroke",
    stylers: [{ color: "#1b212b" }],
  },
  {
    featureType: "road",
    elementType: "labels.text.fill",
    stylers: [{ color: "#b6c2d1" }],
  },
  {
    featureType: "road.highway",
    elementType: "geometry",
    stylers: [{ color: "#3b475a" }],
  },
  {
    featureType: "road.highway",
    elementType: "geometry.stroke",
    stylers: [{ color: "#1f2835" }],
  },
  {
    featureType: "road.highway",
    elementType: "labels.text.fill",
    stylers: [{ color: "#f3d19c" }],
  },
  {
    featureType: "water",
    elementType: "geometry",
    stylers: [{ color: "#131b26" }],
  },
  {
    featureType: "water",
    elementType: "labels.text.fill",
    stylers: [{ color: "#515c6d" }],
  },
];

let googleMapsLoaderPromise: Promise<any> | null = null;

export function getGoogleMapsGlobal(): any | null {
  if (typeof window === "undefined") return null;
  const g = (window as unknown as { google?: { maps?: any } }).google;
  return g?.maps ? g.maps : null;
}

export function loadGoogleMapsApi(): Promise<any> {
  const existing = getGoogleMapsGlobal();
  if (existing) return Promise.resolve(existing);

  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.reject(new Error("Google Maps JS API requer ambiente de navegador."));
  }

  if (googleMapsLoaderPromise) return googleMapsLoaderPromise;

  googleMapsLoaderPromise = new Promise((resolve, reject) => {
    const key = GOOGLE_MAPS_API_KEY.trim();
    if (!key) {
      googleMapsLoaderPromise = null;
      reject(new Error("Google Maps API Key não configurada."));
      return;
    }

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[data-google-maps-loader="true"]'
    );

    const onReady = () => {
      const maps = getGoogleMapsGlobal();
      if (maps) {
        resolve(maps);
      } else {
        googleMapsLoaderPromise = null;
        reject(new Error("Google Maps carregou sem inicializar window.google.maps."));
      }
    };

    if (existingScript) {
      if (getGoogleMapsGlobal()) {
        onReady();
        return;
      }
      existingScript.addEventListener("load", onReady, { once: true });
      existingScript.addEventListener(
        "error",
        () => {
          googleMapsLoaderPromise = null;
          reject(new Error("Falha ao carregar Google Maps JS API."));
        },
        { once: true }
      );
      return;
    }

    const callbackName = "__duarteGoogleMapsInit";
    (window as unknown as Record<string, unknown>)[callbackName] = () => {
      delete (window as unknown as Record<string, unknown>)[callbackName];
      onReady();
    };

    const script = document.createElement("script");
    script.dataset.googleMapsLoader = "true";
    script.async = true;
    script.defer = true;
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(
      key
    )}&libraries=places,geometry&language=pt-BR&region=BR&callback=${callbackName}`;

    const timeout = window.setTimeout(() => {
      if (!getGoogleMapsGlobal()) {
        googleMapsLoaderPromise = null;
        reject(new Error("Tempo limite excedido ao carregar Google Maps."));
      }
    }, 15_000);

    script.addEventListener("load", () => window.clearTimeout(timeout), { once: true });
    script.addEventListener(
      "error",
      () => {
        window.clearTimeout(timeout);
        googleMapsLoaderPromise = null;
        reject(new Error("Falha de rede ao carregar Google Maps JS API."));
      },
      { once: true }
    );

    document.head.appendChild(script);
  });

  return googleMapsLoaderPromise;
}
