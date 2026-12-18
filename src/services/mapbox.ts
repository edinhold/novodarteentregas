/**
 * Serviço oficial unificado da Mapbox API (Geocoding v6, Directions v5, Matrix v5).
 * Cumpre integralmente os requisitos para Primavera do Leste - MT - Brasil.
 */

import {
  assertMapboxToken,
  hasMapboxToken,
  MAPBOX_GEOCODE_FORWARD_URL,
  MAPBOX_GEOCODE_REVERSE_URL,
  MAPBOX_DIRECTIONS_URL,
  MAPBOX_MATRIX_URL,
  MAPBOX_REQUEST_TIMEOUT_MS,
  PRIMAVERA_DO_LESTE,
} from "@/config/mapbox";
import {
  GOOGLE_MAPS_API_KEY,
  GOOGLE_MAPS_GEOCODE_URL,
  GOOGLE_MAPS_REQUEST_TIMEOUT_MS,
  loadGoogleMapsApi,
} from "@/config/googleMaps";

export type RouteProfile = "driving" | "cycling" | "walking";

export type MapboxErrorType =
  | "ADDRESS_NOT_FOUND"
  | "OUTSIDE_CITY"
  | "LOW_ACCURACY"
  | "AUTH_ERROR"
  | "RATE_LIMIT"
  | "NETWORK_ERROR"
  | "MAPBOX_API_ERROR"
  | "ROUTE_NOT_FOUND"
  | "INVALID_COORDINATES";

export class MapboxServiceError extends Error {
  public readonly type: MapboxErrorType;
  public readonly userMessage: string;
  public readonly details?: unknown;

  constructor(type: MapboxErrorType, userMessage: string, details?: unknown) {
    super(userMessage);
    this.name = "MapboxServiceError";
    this.type = type;
    this.userMessage = userMessage;
    this.details = details;
  }
}

/** Interface oficial para endereço formatado e componentes extraídos */
export interface MapboxParsedAddress {
  /** Endereço completo formatado: "Rua X, 123, Bairro Y, Primavera do Leste - MT" */
  fullAddress: string;
  /** Nome da rua / logradouro */
  street: string;
  /** Número do imóvel */
  number: string;
  /** Bairro / subdivisão */
  neighborhood: string;
  /** Cidade validada */
  city: string;
  /** Estado ("Mato Grosso") */
  state: string;
  /** Sigla do estado ("MT") */
  stateCode: string;
  /** País ("Brasil") */
  country: string;
  /** CEP / Postcode */
  postalCode: string;
  /** Coordenadas internas { latitude, longitude } */
  coordinates: {
    latitude: number;
    longitude: number;
  };
  /** Coordenadas Mapbox [longitude, latitude] */
  lngLat: [number, number];
  /** Identificador oficial da feição na Mapbox */
  mapboxId: string;
  /** Tipo da feição ("address", "street", "neighborhood", etc.) */
  featureType: string;
  /** Confiança da correspondência */
  confidence?: string;
  /** Indica se pertence comprovadamente a Primavera do Leste - MT */
  isValidPrimavera: boolean;
  /** Categoria identificada do local: condomínio, comércio/supermercado, avenida, rua, etc. */
  placeCategory?: string;
  /** Rótulo amigável da categoria (ex: "Condomínio", "Supermercado / Comércio", "Avenida", "Rua") */
  placeCategoryLabel?: string;
}

export type LocationCategoryType =
  | "condominium"
  | "commercial"
  | "avenue"
  | "street"
  | "neighborhood"
  | "other";

export interface LocationCategoryInfo {
  type: LocationCategoryType;
  label: string;
  badge: string;
  iconName: "building" | "store" | "navigation" | "map-pin" | "home";
}

/**
 * Identifica com precisão se o endereço é Condomínio, Supermercado/Comércio, Avenida, Rua, etc.
 */
export function detectLocationCategory(
  name: string,
  fullAddress?: string,
  featureType?: string,
  extra?: { osmClass?: string; osmType?: string; poiCategory?: string }
): LocationCategoryInfo {
  const text = `${name || ""} ${fullAddress || ""}`.toLowerCase();

  // 1. Condomínio e Residenciais Fechados
  if (
    /\b(condom[íi]nio|residencial|edif[íi]cio|ed\.?|cond\.?|res\.?|village|ville|portal|parque dos buritis|cidade jardim|ch[áa]caras|vila|residence|apartamento|apto|bloco|torre)\b/i.test(
      text
    ) ||
    extra?.osmType === "residential" ||
    featureType === "residential"
  ) {
    return {
      type: "condominium",
      label: "Condomínio / Residencial",
      badge: "Condomínio",
      iconName: "building",
    };
  }

  // 2. Supermercados, Mercados, Comércios, Farmácias, Centros Comerciais
  if (
    /\b(supermercado|mercado|atacad[ãa]o|hipermercado|shopping|loja|farm[áa]cia|drogaria|panificadora|padaria|a[çc]ougue|posto|hospital|cl[íi]nica|centro m[ée]dico|restaurante|lanchonete|pizzaria|barbearia|oficina|distribuidora|marmoraria|concession[áa]ria|com[ée]rcio|agropecu[áa]ria|auto pe[çc]as|materiais de constru[çc][ãa]o|hotel|pousada)\b/i.test(
      text
    ) ||
    featureType === "poi" ||
    extra?.osmClass === "shop" ||
    extra?.osmClass === "amenity" ||
    extra?.poiCategory?.includes("grocery") ||
    extra?.poiCategory?.includes("supermarket")
  ) {
    return {
      type: "commercial",
      label: "Supermercado / Comércio",
      badge: "Supermercado / Comércio",
      iconName: "store",
    };
  }

  // 3. Avenidas e Rodovias
  if (
    /\b(avenida|av\.?|av\b|rodovia|rod\.?|rod\b|br-\d+|mt-\d+)\b/i.test(name) ||
    /\b(avenida|av\.?|av\b)\b/i.test(text)
  ) {
    return {
      type: "avenue",
      label: "Avenida / Rodovia",
      badge: "Avenida",
      iconName: "navigation",
    };
  }

  // 4. Ruas, Travessas, Alamedas
  if (
    /\b(rua|r\.?|r\b|travessa|tv\.?|alameda|al\.?|beco|estrada)\b/i.test(name) ||
    /\b(rua|r\.?|travessa|alameda)\b/i.test(text)
  ) {
    return {
      type: "street",
      label: "Rua",
      badge: "Rua",
      iconName: "map-pin",
    };
  }

  // 5. Bairros e Loteamentos
  if (
    featureType === "neighborhood" ||
    featureType === "locality" ||
    /\b(bairro|jardim|jd\.?|parque|pq\.?|setor|centro)\b/i.test(name)
  ) {
    return {
      type: "neighborhood",
      label: "Bairro / Setor",
      badge: "Bairro",
      iconName: "home",
    };
  }

  return {
    type: "other",
    label: "Endereço",
    badge: "Endereço",
    iconName: "map-pin",
  };
}

/** Interface da resposta de rota oficial da Mapbox Directions v5 */
export interface MapboxRouteResult {
  /** Distância real da rota em metros (retorno bruto da Mapbox) */
  distanceMeters: number;
  /** Distância convertida UMA ÚNICA VEZ para quilômetros (distanceMeters / 1000) */
  distanceKm: number;
  /** Duração em segundos */
  durationSeconds: number;
  /** Duração em minutos (durationSeconds / 60) */
  durationMin: number;
  /** Geometria da rota adaptada para renderização no Leaflet: [latitude, longitude][] */
  geometry: [number, number][];
  /** Perfil de locomoção utilizado */
  profile: RouteProfile;
}

interface MapboxGeocodeFeature {
  id: string;
  type: "Feature";
  geometry: {
    type: "Point";
    coordinates: [number, number]; // [longitude, latitude]
  };
  properties: {
    mapbox_id?: string;
    feature_type?: string;
    name?: string;
    name_preferred?: string;
    place_formatted?: string;
    full_address?: string;
    coordinates?: {
      longitude: number;
      latitude: number;
    };
    context?: {
      address?: {
        name?: string;
        address_number?: string;
        street_name?: string;
      };
      street?: {
        name?: string;
      };
      neighborhood?: {
        name?: string;
      };
      locality?: {
        name?: string;
      };
      district?: {
        name?: string;
      };
      postcode?: {
        name?: string;
      };
      place?: {
        name?: string;
      };
      region?: {
        name?: string;
        region_code?: string;
      };
      country?: {
        name?: string;
        country_code?: string;
      };
    };
    match_code?: {
      confidence?: string;
    };
  };
}

interface MapboxGeocodeResponse {
  type: "FeatureCollection";
  features: MapboxGeocodeFeature[];
  attribution?: string;
}

/**
 * Validação rigorosa de coordenadas geográficas
 */
export function isValidCoordinate(latitude: number, longitude: number): boolean {
  return (
    typeof latitude === "number" &&
    typeof longitude === "number" &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    !isNaN(latitude) &&
    !isNaN(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180 &&
    !(latitude === 0 && longitude === 0)
  );
}

/**
 * Valida se as coordenadas estão dentro da área de Primavera do Leste - MT
 */
export function isWithinPrimaveraBounds(lat: number, lng: number): boolean {
  if (!isValidCoordinate(lat, lng)) return false;
  return lat >= -15.80 && lat <= -15.35 && lng >= -54.55 && lng <= -54.05;
}

/**
 * Extrai número do imóvel a partir de uma string de endereço
 */
export function extractHouseNumber(text: string): string {
  if (!text) return "";
  const trimmed = text.trim();

  // Se o texto for apenas o nome de uma rua numerada (ex: "Rua 2", "Rua 15", "Av 1"), não é número de casa
  if (
    /^\s*(?:rua|r\.|av\.|avenida|alameda|travessa|tv\.|rodovia|rod\.)\s+\d+[a-zA-Z]?\s*$/i.test(
      trimmed
    )
  ) {
    return "";
  }

  const patterns = [
    /(?:,|n[ºo°]?|número|num|casa|lote|apto|qd\.?\s*\d+\s*lt\.?)\s*[:.]?\s*(\d{1,6}[a-zA-Z]?)\b/i,
    /,\s*(\d{1,6}[a-zA-Z]?)\b/,
    /\b(\d{1,6}[a-zA-Z]?)\s*$/m,
  ];

  for (const pattern of patterns) {
    const match = trimmed.match(pattern);
    if (match && match[1]) {
      return match[1].trim();
    }
  }
  return "";
}

/**
 * Valida se a feição retornada pertence comprovadamente a Primavera do Leste - MT - Brasil
 */
export function validatePrimaveraFeature(feature: MapboxGeocodeFeature): {
  valid: boolean;
  reason?: string;
} {
  const [lng, lat] = feature.geometry.coordinates;

  if (!isValidCoordinate(lat, lng)) {
    return { valid: false, reason: "Coordenadas retornadas pela Mapbox são inválidas." };
  }

  // 1. Coordenadas DEVEM estar dentro da área de Primavera do Leste
  if (!isWithinPrimaveraBounds(lat, lng)) {
    return {
      valid: false,
      reason: "O endereço localizado está fora dos limites de Primavera do Leste - MT.",
    };
  }

  const context = feature.properties.context || {};
  const placeName = (context.place?.name || "").toLowerCase().trim();
  const regionCode = (context.region?.region_code || "").toUpperCase().trim();
  const countryCode = (context.country?.country_code || "").toUpperCase().trim();

  // 2. País deve ser Brasil se informado explicitamente
  if (countryCode && countryCode !== "BR") {
    return { valid: false, reason: "Endereço localizado fora do Brasil." };
  }

  // 3. Estado deve ser MT se informado explicitamente
  if (regionCode && regionCode !== "MT") {
    return { valid: false, reason: "Endereço localizado fora de Mato Grosso (MT)." };
  }

  // 4. Se a feição identificou especificamente outro município conhecido fora de Primavera do Leste, rejeitar
  const otherCities = [
    "cuiabá", "cuiaba", "rondonópolis", "rondonopolis", "campo verde",
    "paranatinga", "poxoréu", "poxoreu", "barra do garças", "barra do garcas",
    "sinop", "sorriso", "lucas do rio verde", "nova mutum", "são paulo", "rio de janeiro"
  ];
  if (placeName && otherCities.some(city => placeName.includes(city)) && !placeName.includes("primavera do leste")) {
    return {
      valid: false,
      reason: `O endereço encontrado pertence a outro município (${context.place?.name}). Apenas Primavera do Leste - MT é aceito.`,
    };
  }

  return { valid: true };
}

/**
 * Parser unificado para as feições da Mapbox Geocoding API v6
 */
export function parseMapboxFeature(
  feature: MapboxGeocodeFeature,
  userTypedNumber?: string
): MapboxParsedAddress {
  const [lng, lat] = feature.geometry.coordinates;
  const context = feature.properties.context || {};

  let street =
    context.address?.street_name ||
    context.street?.name ||
    (feature.properties.feature_type === "street" || feature.properties.feature_type === "address"
      ? feature.properties.name
      : "") ||
    "";

  if (!street && feature.properties.feature_type !== "place") {
    street = feature.properties.name || "";
  }

  const houseNumber =
    context.address?.address_number ||
    (context.address?.name && /^\d+[a-zA-Z]?$/.test(context.address.name)
      ? context.address.name
      : "") ||
    userTypedNumber ||
    "";

  if (houseNumber && street) {
    const numRegex = new RegExp(`\\s+${houseNumber}$`, "i");
    if (numRegex.test(street)) {
      street = street.replace(numRegex, "").trim();
    }
  }

  // Bairro / localidade: NUNCA usar name_preferred como fallback genérico pois ele contém o nome da rua!
  let neighborhood =
    context.neighborhood?.name ||
    context.locality?.name ||
    context.district?.name ||
    (feature.properties.feature_type === "neighborhood" ? feature.properties.name : "") ||
    "";

  // Se neighborhood for igual ou já estiver contido na rua ou cidade, limpa para evitar duplicidade
  const lowerStreet = street.toLowerCase();
  const lowerNeigh = neighborhood.toLowerCase();
  if (
    lowerNeigh &&
    (lowerNeigh === lowerStreet ||
      lowerStreet.includes(lowerNeigh) ||
      lowerNeigh.includes("primavera do leste"))
  ) {
    neighborhood = "";
  }

  let city = context.place?.name || PRIMAVERA_DO_LESTE.CITY_NAME;
  if (!city || !city.toLowerCase().includes("primavera")) {
    city = PRIMAVERA_DO_LESTE.CITY_NAME;
  }
  const state = context.region?.name || PRIMAVERA_DO_LESTE.STATE_NAME;
  const stateCode = context.region?.region_code || PRIMAVERA_DO_LESTE.STATE_CODE;
  const country = context.country?.name || PRIMAVERA_DO_LESTE.COUNTRY_NAME;
  const postalCode = context.postcode?.name || "";

  const addressParts: string[] = [];
  if (street) {
    addressParts.push(houseNumber ? `${street}, ${houseNumber}` : street);
  }
  if (neighborhood) {
    addressParts.push(neighborhood);
  }
  addressParts.push(`${city} - ${stateCode}`);

  const fullAddress =
    addressParts.length > 0
      ? addressParts.join(", ")
      : feature.properties.full_address || feature.properties.name || "";

  const validation = validatePrimaveraFeature(feature);
  const categoryInfo = detectLocationCategory(
    feature.properties.name || street,
    fullAddress,
    feature.properties.feature_type,
    { poiCategory: (feature.properties as any).poi_category }
  );

  return {
    fullAddress,
    street,
    number: houseNumber,
    neighborhood,
    city,
    state,
    stateCode,
    country,
    postalCode,
    coordinates: {
      latitude: lat,
      longitude: lng,
    },
    lngLat: [lng, lat],
    mapboxId: feature.properties.mapbox_id || feature.id,
    featureType: feature.properties.feature_type || "address",
    confidence: feature.properties.match_code?.confidence,
    isValidPrimavera: validation.valid,
    placeCategory: categoryInfo.type,
    placeCategoryLabel: categoryInfo.badge,
  };
}

/**
 * Normaliza abreviações comuns de logradouros, bairros e condomínios em português (sem exigir CEP)
 */
export function normalizePrimaveraAddressQuery(rawInput: string): string {
  return rawInput
    .trim()
    // Remove tags de categoria inseridas pelo painel (ex: [Condomínio], [Comércio/Supermercado])
    .replace(/\[[^\]]+\]/g, " ")
    // Remove indicador "S/N" (sem número) para não atrapalhar a busca do logradouro
    .replace(/\bS\s*\/\s*N\b/gi, " ")
    // Remove eventual CEP digitado para não restringir/confundir buscas locais sem CEP
    .replace(/\b\d{5}-?\d{3}\b/g, " ")
    .replace(/\bn[ºo°]\s*/gi, " ")
    .replace(/^(av\.?|av)\s+/i, "Avenida ")
    .replace(/\b(av\.?)\s+/gi, "Avenida ")
    .replace(/^(r\.?|r)\s+/i, "Rua ")
    .replace(/\b(r\.?)\s+/gi, "Rua ")
    .replace(/^(cond\.?|cond)\s+/i, "Condomínio ")
    .replace(/\b(cond\.?)\s+/gi, "Condomínio ")
    .replace(/^(res\.?|res)\s+/i, "Residencial ")
    .replace(/\b(res\.?)\s+/gi, "Residencial ")
    .replace(/^(jd\.?|jd)\s+/i, "Jardim ")
    .replace(/\b(jd\.?)\s+/gi, "Jardim ")
    .replace(/^(pq\.?|pq)\s+/i, "Parque ")
    .replace(/\b(pq\.?)\s+/gi, "Parque ")
    .replace(/^(st\.?|st)\s+/i, "Setor ")
    .replace(/^(al\.?|al)\s+/i, "Alameda ")
    .replace(/^(tv\.?|tv)\s+/i, "Travessa ")
    .replace(/^(rod\.?|rod)\s+/i, "Rodovia ")
    .replace(/^(p[çc]a?\.?)\s+/i, "Praça ")
    // Padroniza setores Primavera 1 / 2 / 3 -> Primavera I / II / III
    .replace(/\bprimavera\s+1\b/gi, "Primavera I")
    .replace(/\bprimavera\s+2\b/gi, "Primavera II")
    .replace(/\bprimavera\s+3\b/gi, "Primavera III")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Prepara a query de busca garantindo foco em Primavera do Leste - MT - Brasil.
 * Evita anexar "Mato Grosso" na string de busca da Mapbox v6, pois o motor da Mapbox
 * interpreta "Mato Grosso" como token de logradouro e retorna falsos positivos na "Avenida Mato Grosso".
 */
function buildPrimaveraQuery(rawInput: string): string {
  const cleaned = normalizePrimaveraAddressQuery(rawInput);
  if (!cleaned) return "";

  const lower = cleaned.toLowerCase();
  const hasCity = lower.includes("primavera do leste");

  return hasCity ? cleaned : `${cleaned}, Primavera do Leste`;
}

const ADDRESS_STOP_WORDS = new Set([
  "rua",
  "avenida",
  "alameda",
  "travessa",
  "rodovia",
  "estrada",
  "praca",
  "beco",
  "condominio",
  "residencial",
  "jardim",
  "parque",
  "setor",
  "bairro",
  "loteamento",
  "vila",
  "primavera",
  "leste",
  "mato",
  "grosso",
  "brasil",
  "mt",
  "de",
  "da",
  "do",
  "das",
  "dos",
  "em",
  "no",
  "na",
]);

function normalizeTextForMatch(text: string): string {
  return (text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function extractSignificantQueryTokens(rawQuery: string, detectedNumber?: string): string[] {
  const normalized = normalizeTextForMatch(normalizePrimaveraAddressQuery(rawQuery));
  const rawTokens = normalized
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !ADDRESS_STOP_WORDS.has(t));

  const numNorm = normalizeTextForMatch(detectedNumber || "");
  const nonNumeric = rawTokens.filter((t) => t !== numNorm && !/^\d+$/.test(t));

  // Se há palavras significativas (ex: "flores" em "Rua das Flores, 123"), usa apenas elas para evitar
  // que o número da casa cause falsos positivos em outras ruas (ex: "Avenida Mato Grosso 123").
  if (nonNumeric.length > 0) {
    return nonNumeric;
  }

  // Caso contrário (ex: "Rua 10"), mantém o número para casar com o nome da rua ("Rua 10 de Julho")
  return rawTokens;
}

function isRelevantAddressCandidate(
  item: MapboxParsedAddress,
  rawQuery: string,
  detectedNumber?: string
): boolean {
  const normalizedQuery = normalizeTextForMatch(normalizePrimaveraAddressQuery(rawQuery));
  if (normalizedQuery === "primavera do leste" || normalizedQuery === "primavera") {
    return true;
  }

  const tokens = extractSignificantQueryTokens(rawQuery, detectedNumber);
  if (tokens.length === 0) {
    return true;
  }

  const streetHay = normalizeTextForMatch(item.street);
  const fullHay = normalizeTextForMatch(`${item.street} ${item.neighborhood} ${item.fullAddress}`);

  // Se todos os tokens são numéricos (ex: "Rua 10"), o número deve aparecer no nome da rua/bairro,
  // e não apenas no número predial de uma rua aleatória ("Rua Lesmo, 10").
  const allNumeric = tokens.every((t) => /^\d+$/.test(t));
  if (allNumeric) {
    return tokens.some((t) => {
      const re = new RegExp(`(^|\\b)${t}(\\b|$)`);
      return re.test(streetHay) || re.test(normalizeTextForMatch(item.neighborhood));
    });
  }

  return tokens.some((t) => fullHay.includes(t));
}

/**
 * Busca complementar via Photon (Komoot/OSM) com foco geográfico em Primavera do Leste - MT.
 * Suporta busca por prefixo/aproximação de ruas, avenidas, bairros e condomínios.
 */
async function fetchPhotonSuggestions(
  query: string,
  limit: number = 8,
  detectedNumber?: string,
  signal?: AbortSignal
): Promise<MapboxParsedAddress[]> {
  const results: MapboxParsedAddress[] = [];
  const normalized = normalizePrimaveraAddressQuery(query);
  if (normalized.length < 3) return results;

  const queryForPhoton = normalized.toLowerCase().includes("primavera do leste")
    ? normalized
    : `${normalized} Primavera do Leste`;

  try {
    const url = new URL("https://photon.komoot.io/api/");
    url.searchParams.set("q", queryForPhoton);
    url.searchParams.set("lat", PRIMAVERA_DO_LESTE.CENTER_LAT_LNG.lat.toString());
    url.searchParams.set("lon", PRIMAVERA_DO_LESTE.CENTER_LAT_LNG.lng.toString());
    url.searchParams.set("bbox", PRIMAVERA_DO_LESTE.BBOX.join(","));
    url.searchParams.set("limit", limit.toString());

    const res = await fetch(url.toString(), {
      signal,
      headers: { Accept: "application/json" },
    });

    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.features)) {
        for (const feat of data.features) {
          const coords = feat?.geometry?.coordinates;
          if (!Array.isArray(coords) || coords.length < 2) continue;
          const lngNum = Number(coords[0]);
          const latNum = Number(coords[1]);
          if (!isValidCoordinate(latNum, lngNum) || !isWithinPrimaveraBounds(latNum, lngNum)) {
            continue;
          }

          const props = feat.properties || {};
          const cityName = normalizeTextForMatch(props.city || props.county || "");
          if (cityName && !cityName.includes("primavera")) {
            continue;
          }

          const road = (props.name || props.street || props.district || props.locality || "").trim();
          if (!road) continue;

          const suburb = (props.district || props.locality || "").trim();
          const hNum = (props.housenumber || detectedNumber || "").trim();
          const cat = detectLocationCategory(road, `${road} ${suburb}`, props.type, {
            osmClass: props.osm_key,
            osmType: props.osm_value,
          });
          const fType =
            cat.type === "neighborhood"
              ? "neighborhood"
              : cat.type === "condominium" || cat.type === "commercial"
                ? "locality"
                : "address";

          results.push({
            fullAddress: `${road}${hNum ? ", " + hNum : ""}${suburb && suburb.toLowerCase() !== road.toLowerCase() ? ", " + suburb : ""
              }, Primavera do Leste - MT`,
            street: road,
            number: hNum,
            neighborhood: suburb.toLowerCase() === road.toLowerCase() ? "" : suburb,
            city: "Primavera do Leste",
            state: "Mato Grosso",
            stateCode: "MT",
            country: "Brasil",
            postalCode: props.postcode || "",
            coordinates: { latitude: latNum, longitude: lngNum },
            lngLat: [lngNum, latNum],
            mapboxId: `photon-${props.osm_id || Math.random().toString(36).substring(7)}`,
            featureType: fType,
            isValidPrimavera: true,
            placeCategory: cat.type,
            placeCategoryLabel: cat.badge,
          });
        }
      }
    }
  } catch (err) {
    console.warn("[PhotonFallback] Erro ao buscar endereços:", err);
  }

  if (results.length === 0 && detectedNumber) {
    const streetOnly = query.replace(new RegExp(`[,\\s]*${detectedNumber}\\b`, "i"), "").trim();
    if (streetOnly.length >= 3 && streetOnly !== query) {
      return fetchPhotonSuggestions(streetOnly, limit, detectedNumber, signal);
    }
  }

  return results;
}

/**
 * Fallback via OpenStreetMap Nominatim com foco exclusivo em Primavera do Leste - MT (bounded=1)
 */
async function fetchNominatimSuggestions(
  query: string,
  limit: number = 8,
  detectedNumber?: string,
  signal?: AbortSignal
): Promise<MapboxParsedAddress[]> {
  const results: MapboxParsedAddress[] = [];
  try {
    const normalized = normalizePrimaveraAddressQuery(query);
    const nomQuery = normalized.toLowerCase().includes("primavera do leste")
      ? normalized
      : `${normalized}, Primavera do Leste, MT`;
    const nomUrl = `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&namedetails=1&extratags=1&countrycodes=br&viewbox=${encodeURIComponent(
      PRIMAVERA_DO_LESTE.NOMINATIM_VIEWBOX
    )}&bounded=1&limit=${limit}&q=${encodeURIComponent(nomQuery)}`;
    const nomRes = await fetch(nomUrl, {
      signal,
      headers: { "Accept-Language": "pt-BR" },
    });
    if (nomRes.ok) {
      const nomData = await nomRes.json();
      if (Array.isArray(nomData)) {
        for (const item of nomData) {
          const latNum = parseFloat(item.lat);
          const lonNum = parseFloat(item.lon);
          if (isValidCoordinate(latNum, lonNum) && isWithinPrimaveraBounds(latNum, lonNum)) {
            const addr = item.address || {};
            const itemName = (item.name || item.namedetails?.name || "").trim();
            const isPlaceOrCondo =
              item.class === "landuse" ||
              item.type === "residential" ||
              item.class === "building" ||
              item.class === "shop" ||
              item.class === "amenity" ||
              item.class === "place";
            const road =
              (isPlaceOrCondo && itemName ? itemName : "") ||
              addr.residential ||
              addr.building ||
              addr.road ||
              addr.pedestrian ||
              addr.neighbourhood ||
              addr.suburb ||
              itemName ||
              (item.display_name ? item.display_name.split(",")[0] : query);
            const suburb =
              addr.suburb ||
              addr.neighbourhood ||
              addr.city_district ||
              (addr.road && road !== addr.road ? addr.road : "") ||
              "";
            const hNum = addr.house_number || detectedNumber || "";
            const cat = detectLocationCategory(road || item.display_name, item.display_name, item.type, {
              osmClass: item.class,
              osmType: item.type,
            });
            const fType =
              cat.type === "neighborhood"
                ? "neighborhood"
                : cat.type === "condominium" || cat.type === "commercial"
                  ? "locality"
                  : "address";
            results.push({
              fullAddress: `${road}${hNum ? ", " + hNum : ""}${suburb && suburb.toLowerCase() !== road.toLowerCase() ? ", " + suburb : ""}, Primavera do Leste - MT`,
              street: road,
              number: hNum,
              neighborhood: suburb,
              city: "Primavera do Leste",
              state: "Mato Grosso",
              stateCode: "MT",
              country: "Brasil",
              postalCode: addr.postcode || "",
              coordinates: { latitude: latNum, longitude: lonNum },
              lngLat: [lonNum, latNum],
              mapboxId: `osm-${item.place_id || item.osm_id || Math.random().toString(36).substring(7)}`,
              featureType: fType,
              isValidPrimavera: true,
              placeCategory: cat.type,
              placeCategoryLabel: cat.badge,
            });
          }
        }
      }
    }
  } catch (err) {
    console.warn("[NominatimFallback] Erro ao buscar endereços:", err);
  }

  // Fallback para nome de logradouro se a busca exata com número não retornou resultados
  if (results.length === 0 && detectedNumber) {
    const streetOnly = query.replace(new RegExp(`[,\\s]*${detectedNumber}\\b`, "i"), "").trim();
    if (streetOnly.length >= 3 && streetOnly !== query) {
      return fetchNominatimSuggestions(streetOnly, limit, detectedNumber, signal);
    }
  }

  return results;
}

async function fetchOsmComplementarySuggestions(
  query: string,
  limit: number,
  detectedNumber?: string,
  signal?: AbortSignal
): Promise<MapboxParsedAddress[]> {
  const [photonRes, nomRes] = await Promise.allSettled([
    fetchPhotonSuggestions(query, limit, detectedNumber, signal),
    fetchNominatimSuggestions(query, limit, detectedNumber, signal),
  ]);

  const combined: MapboxParsedAddress[] = [];
  if (photonRes.status === "fulfilled") combined.push(...photonRes.value);
  if (nomRes.status === "fulfilled") combined.push(...nomRes.value);
  return combined;
}

interface GoogleGeocodeAddressComponent {
  long_name: string;
  short_name: string;
  types: string[];
}

interface GoogleGeocodeResult {
  place_id: string;
  formatted_address: string;
  types?: string[];
  address_components?: GoogleGeocodeAddressComponent[];
  geometry?: {
    location?: { lat: number; lng: number };
    location_type?: string;
  };
}

function getGoogleComponent(
  components: GoogleGeocodeAddressComponent[] | undefined,
  types: string[]
): GoogleGeocodeAddressComponent | undefined {
  if (!Array.isArray(components)) return undefined;
  return components.find((c) => types.some((t) => c.types.includes(t)));
}

function parseGoogleGeocodeResult(
  result: GoogleGeocodeResult,
  userNumber?: string
): MapboxParsedAddress | null {
  const lat = Number(result.geometry?.location?.lat);
  const lng = Number(result.geometry?.location?.lng);
  if (!isValidCoordinate(lat, lng)) return null;

  const components = result.address_components || [];
  const streetComp = getGoogleComponent(components, ["route"]);
  const numberComp = getGoogleComponent(components, ["street_number"]);
  const neighborhoodComp = getGoogleComponent(components, [
    "sublocality_level_1",
    "sublocality",
    "neighborhood",
  ]);
  const cityComp = getGoogleComponent(components, [
    "administrative_area_level_2",
    "locality",
  ]);
  const stateComp = getGoogleComponent(components, ["administrative_area_level_1"]);
  const countryComp = getGoogleComponent(components, ["country"]);
  const postalComp = getGoogleComponent(components, ["postal_code"]);

  const street = streetComp?.long_name || result.formatted_address.split(",")[0]?.trim() || "";
  const number = numberComp?.long_name || userNumber || "";
  const neighborhood = neighborhoodComp?.long_name || "";
  const city = cityComp?.long_name || "Primavera do Leste";
  const stateCode = stateComp?.short_name || "MT";
  const state = stateComp?.long_name || "Mato Grosso";
  const country = countryComp?.long_name || "Brasil";
  const postalCode = postalComp?.long_name || "";

  const inBounds = isWithinPrimaveraBounds(lat, lng);
  const normalizedCity = city.toLowerCase();
  const isPrimaveraCity =
    normalizedCity.includes("primavera do leste") ||
    result.formatted_address.toLowerCase().includes("primavera do leste");
  const isValidPrimavera = inBounds && (isPrimaveraCity || !cityComp);

  const featureType = result.types?.includes("street_address") || result.types?.includes("premise")
    ? "address"
    : result.types?.includes("route")
      ? "street"
      : result.types?.includes("sublocality") || result.types?.includes("neighborhood")
        ? "neighborhood"
        : result.types?.includes("locality")
          ? "place"
          : "poi";

  const streetWithNumber =
    street && number && !street.includes(number) ? `${street}, ${number}` : street || number;
  const fullParts = [
    streetWithNumber,
    neighborhood,
    `${city} - ${stateCode}`,
  ].filter(Boolean);
  const fullAddress = fullParts.join(", ") || result.formatted_address;

  const catInfo = detectLocationCategory(street, fullAddress, featureType);

  return {
    fullAddress,
    street,
    number,
    neighborhood,
    city,
    state,
    stateCode,
    country,
    postalCode,
    coordinates: { latitude: lat, longitude: lng },
    lngLat: [lng, lat],
    mapboxId: result.place_id || `google-${lat}-${lng}`,
    featureType,
    confidence: result.geometry?.location_type || "ROOFTOP",
    isValidPrimavera,
    placeCategory: catInfo.type,
    placeCategoryLabel: catInfo.badge,
  };
}

async function fetchGoogleGeocodeForward(
  query: string,
  limit: number,
  userNumber?: string,
  signal?: AbortSignal
): Promise<MapboxParsedAddress[]> {
  const apiKey = GOOGLE_MAPS_API_KEY?.trim();
  if (!apiKey) return [];

  const fullQuery = buildPrimaveraQuery(query);
  const url = new URL(GOOGLE_MAPS_GEOCODE_URL);
  url.searchParams.set("address", fullQuery);
  url.searchParams.set("components", "country:BR");
  url.searchParams.set("bounds", "-15.80,-54.55|-15.35,-54.05");
  url.searchParams.set("region", "br");
  url.searchParams.set("language", "pt-BR");
  url.searchParams.set("key", apiKey);

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), GOOGLE_MAPS_REQUEST_TIMEOUT_MS);
    const activeSignal = signal || controller.signal;

    const response = await fetch(url.toString(), {
      signal: activeSignal,
      headers: { Accept: "application/json" },
    });

    clearTimeout(timeoutId);
    if (!response.ok) return [];

    const data = await response.json();
    if (!data || !Array.isArray(data.results) || data.results.length === 0) {
      return [];
    }

    const parsed: MapboxParsedAddress[] = [];
    for (const item of data.results as GoogleGeocodeResult[]) {
      const entry = parseGoogleGeocodeResult(item, userNumber);
      if (entry && entry.isValidPrimavera && entry.featureType !== "place") {
        parsed.push(entry);
      }
    }
    return parsed.slice(0, limit);
  } catch (err: any) {
    if (err?.name === "AbortError") throw err;
    return [];
  }
}

async function fetchGoogleReverseGeocode(
  latitude: number,
  longitude: number,
  signal?: AbortSignal
): Promise<MapboxParsedAddress | null> {
  const apiKey = GOOGLE_MAPS_API_KEY?.trim();
  if (!apiKey) return null;

  const url = new URL(GOOGLE_MAPS_GEOCODE_URL);
  url.searchParams.set("latlng", `${latitude},${longitude}`);
  url.searchParams.set("language", "pt-BR");
  url.searchParams.set("region", "br");
  url.searchParams.set("key", apiKey);

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), GOOGLE_MAPS_REQUEST_TIMEOUT_MS);
    const activeSignal = signal || controller.signal;

    const response = await fetch(url.toString(), {
      signal: activeSignal,
      headers: { Accept: "application/json" },
    });

    clearTimeout(timeoutId);
    if (!response.ok) return null;

    const data = await response.json();
    if (data?.status === "OK" && Array.isArray(data.results) && data.results.length > 0) {
      return parseGoogleGeocodeResult(data.results[0] as GoogleGeocodeResult);
    }
    return null;
  } catch (err: any) {
    if (err?.name === "AbortError") throw err;
    return null;
  }
}

async function fetchGoogleDirectionsRoute(
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number },
  profile: RouteProfile
): Promise<MapboxRouteResult | null> {
  if (typeof window === "undefined") return null;
  try {
    const maps = await loadGoogleMapsApi();
    if (!maps?.DirectionsService) return null;

    const travelMode =
      profile === "cycling"
        ? maps.TravelMode?.BICYCLING || "BICYCLING"
        : profile === "walking"
          ? maps.TravelMode?.WALKING || "WALKING"
          : maps.TravelMode?.DRIVING || "DRIVING";

    const directionsService = new maps.DirectionsService();
    const result: any = await new Promise((resolve) => {
      directionsService.route(
        {
          origin: { lat: origin.lat, lng: origin.lng },
          destination: { lat: destination.lat, lng: destination.lng },
          travelMode,
        },
        (res: any, status: string) => {
          if (status === "OK" && res?.routes?.length > 0) {
            resolve(res);
          } else {
            resolve(null);
          }
        }
      );
    });

    if (!result?.routes?.[0]) return null;
    const route = result.routes[0];
    const leg = route.legs?.[0];
    const distanceMeters = Number(leg?.distance?.value);
    const durationSeconds = Number(leg?.duration?.value) || 0;
    if (!Number.isFinite(distanceMeters) || distanceMeters < 0) return null;

    const geometry: [number, number][] = Array.isArray(route.overview_path)
      ? route.overview_path.map((pt: any) => [
        typeof pt.lat === "function" ? pt.lat() : Number(pt.lat),
        typeof pt.lng === "function" ? pt.lng() : Number(pt.lng),
      ])
      : [];

    return {
      distanceMeters,
      distanceKm: Number((distanceMeters / 1000).toFixed(2)),
      durationSeconds,
      durationMin: durationSeconds / 60,
      geometry,
      profile,
    };
  } catch {
    return null;
  }
}

/**
 * 1. AUTOCOMPLETE & BUSCA DE SUGESTÕES (Google Maps Geocoding API + Fallbacks)
 */
export async function searchAddressSuggestions(
  query: string,
  options: {
    signal?: AbortSignal;
    limit?: number;
    userNumber?: string;
  } = {}
): Promise<MapboxParsedAddress[]> {
  const token = hasMapboxToken() ? assertMapboxToken() : "";
  const trimmed = query.trim();

  if (trimmed.length < 3) {
    return [];
  }

  const detectedNumber = options.userNumber || extractHouseNumber(trimmed);
  const fullQuery = buildPrimaveraQuery(trimmed);
  const limit = options.limit || 8;

  // 1a. Google Maps Geocoding API como provedor principal
  const googleResults = await fetchGoogleGeocodeForward(
    trimmed,
    limit,
    detectedNumber,
    options.signal
  );
  const relevantGoogle = googleResults.filter((item) =>
    isRelevantAddressCandidate(item, trimmed, detectedNumber)
  );
  if (relevantGoogle.length > 0) {
    return relevantGoogle.slice(0, limit);
  }

  if (!token) {
    const osm = await fetchOsmComplementarySuggestions(trimmed, limit, detectedNumber, options.signal);
    return osm.filter((item) => isRelevantAddressCandidate(item, trimmed, detectedNumber)).slice(0, limit);
  }

  const url = new URL(MAPBOX_GEOCODE_FORWARD_URL);
  url.searchParams.set("q", fullQuery);
  url.searchParams.set("access_token", token);
  url.searchParams.set("country", "br");
  url.searchParams.set("language", "pt");
  url.searchParams.set("autocomplete", "true");
  url.searchParams.set("types", "address,secondary_address,street,neighborhood,locality,place");
  url.searchParams.set("limit", limit.toString());
  url.searchParams.set("bbox", PRIMAVERA_DO_LESTE.BBOX.join(","));
  url.searchParams.set(
    "proximity",
    `${PRIMAVERA_DO_LESTE.CENTER_LNG_LAT[0]},${PRIMAVERA_DO_LESTE.CENTER_LNG_LAT[1]}`
  );

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), MAPBOX_REQUEST_TIMEOUT_MS);
    const activeSignal = options.signal || controller.signal;

    const response = await fetch(url.toString(), {
      signal: activeSignal,
      headers: { Accept: "application/json" },
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      console.warn(`[searchAddressSuggestions] Mapbox retornou status ${response.status}, usando Photon + Nominatim.`);
      const osm = await fetchOsmComplementarySuggestions(trimmed, limit, detectedNumber, activeSignal);
      return osm.filter((item) => isRelevantAddressCandidate(item, trimmed, detectedNumber)).slice(0, limit);
    }

    const data = (await response.json()) as MapboxGeocodeResponse;
    const parsedList: MapboxParsedAddress[] = [];

    if (data && Array.isArray(data.features)) {
      for (const feature of data.features) {
        const parsed = parseMapboxFeature(feature, detectedNumber);
        if (parsed.isValidPrimavera && isRelevantAddressCandidate(parsed, trimmed, detectedNumber)) {
          parsedList.push(parsed);
        }
      }
    }

    // Se Mapbox retornou 0 resultados específicos e a busca continha número predial,
    // tenta buscar pelo nome do logradouro para cidades onde a Mapbox só indexa ruas
    const hasSpecificMapbox = parsedList.some((p) => p.featureType !== "place");
    if (!hasSpecificMapbox && detectedNumber) {
      const streetOnly = trimmed
        .replace(new RegExp(`[,\\s]*${detectedNumber}\\b`, "i"), "")
        .replace(/,\s*,/g, ",")
        .replace(/^[\s,-]+|[\s,-]+$/g, "")
        .trim();
      if (streetOnly.length >= 3 && streetOnly !== trimmed) {
        const streetUrl = new URL(MAPBOX_GEOCODE_FORWARD_URL);
        streetUrl.searchParams.set("q", buildPrimaveraQuery(streetOnly));
        streetUrl.searchParams.set("access_token", token);
        streetUrl.searchParams.set("country", "br");
        streetUrl.searchParams.set("language", "pt");
        streetUrl.searchParams.set("types", "address,secondary_address,street,neighborhood,locality,place");
        streetUrl.searchParams.set("limit", limit.toString());
        streetUrl.searchParams.set("bbox", PRIMAVERA_DO_LESTE.BBOX.join(","));
        streetUrl.searchParams.set(
          "proximity",
          `${PRIMAVERA_DO_LESTE.CENTER_LNG_LAT[0]},${PRIMAVERA_DO_LESTE.CENTER_LNG_LAT[1]}`
        );

        try {
          const streetRes = await fetch(streetUrl.toString(), {
            signal: activeSignal,
            headers: { Accept: "application/json" },
          });
          if (streetRes.ok) {
            const streetData = (await streetRes.json()) as MapboxGeocodeResponse;
            if (streetData && Array.isArray(streetData.features)) {
              for (const feature of streetData.features) {
                const parsed = parseMapboxFeature(feature, detectedNumber);
                if (parsed.isValidPrimavera && isRelevantAddressCandidate(parsed, streetOnly, detectedNumber)) {
                  parsedList.push(parsed);
                }
              }
            }
          }
        } catch (e) {
          console.warn("[searchAddressSuggestions] Fallback de logradouro na Mapbox falhou:", e);
        }
      }
    }

    // Sempre complementa com Photon + Nominatim (OSM) para condomínios, ruas e bairros de Primavera do Leste
    // quando houver menos de `limit` resultados específicos (não genéricos de cidade)
    const specificCount = parsedList.filter((p) => p.featureType !== "place").length;
    if (specificCount < limit) {
      const osmFallbacks = await fetchOsmComplementarySuggestions(trimmed, limit, detectedNumber, activeSignal);
      for (const n of osmFallbacks) {
        if (!isRelevantAddressCandidate(n, trimmed, detectedNumber)) continue;
        const already = parsedList.some(
          (p) => Math.abs(p.coordinates.latitude - n.coordinates.latitude) < 0.0005 &&
            Math.abs(p.coordinates.longitude - n.coordinates.longitude) < 0.0005 &&
            p.street.toLowerCase() === n.street.toLowerCase()
        );
        if (!already) {
          parsedList.push(n);
        }
      }
    }

    // Remove resultado genérico "place" (centro da cidade) se houver qualquer resultado específico
    const normalizedQuery = normalizePrimaveraAddressQuery(trimmed).toLowerCase();
    const isCityOnlyQuery = normalizedQuery === "primavera do leste" || normalizedQuery === "primavera";
    const specificResults = parsedList.filter((p) => p.featureType !== "place");
    const finalResults =
      specificResults.length > 0
        ? specificResults
        : isCityOnlyQuery
          ? parsedList
          : [];

    // Ordena por aderência textual e especificidade (rua/endereço/condomínio/bairro)
    const queryTokens = extractSignificantQueryTokens(trimmed, detectedNumber);
    const normQueryClean = normalizeTextForMatch(normalizePrimaveraAddressQuery(trimmed));

    finalResults.sort((a, b) => {
      const score = (item: MapboxParsedAddress) => {
        let s = 0;
        const streetNorm = normalizeTextForMatch(item.street);
        const hay = normalizeTextForMatch(`${item.street} ${item.neighborhood} ${item.fullAddress}`);
        if (streetNorm && normQueryClean.includes(streetNorm)) s += 25;
        for (const tok of queryTokens) {
          if (streetNorm.includes(tok)) s += 18;
          else if (hay.includes(tok)) s += 8;
        }
        if (item.featureType === "address" || item.featureType === "secondary_address") s += 10;
        else if (item.featureType === "street") s += 8;
        else if (item.placeCategory === "condominium" || item.placeCategory === "commercial") s += 7;
        else if (item.featureType === "neighborhood" || item.featureType === "locality") s += 5;
        return s;
      };
      return score(b) - score(a);
    });

    return finalResults.slice(0, limit);
  } catch (error: any) {
    if (error?.name === "AbortError") {
      return [];
    }
    console.warn("[searchAddressSuggestions] Mapbox falhou, ativando fallback Photon + Nominatim:", error);
    const osm = await fetchOsmComplementarySuggestions(trimmed, limit, detectedNumber, options.signal);
    return osm.filter((item) => isRelevantAddressCandidate(item, trimmed, detectedNumber)).slice(0, limit);
  }
}

/**
 * 2. GEOCODIFICAÇÃO DIRETA (Forward Geocoding v6)
 */
export async function geocodeAddress(
  address: string,
  options: {
    signal?: AbortSignal;
    houseNumber?: string;
  } = {}
): Promise<MapboxParsedAddress> {
  const trimmed = address.trim();
  if (!trimmed) {
    throw new MapboxServiceError(
      "ADDRESS_NOT_FOUND",
      "Nenhum endereço foi fornecido para localização."
    );
  }

  const detectedNumber = options.houseNumber || extractHouseNumber(trimmed);
  let suggestions = await searchAddressSuggestions(trimmed, {
    signal: options.signal,
    limit: 3,
    userNumber: detectedNumber,
  });

  // Se não encontrou e possui número, tenta buscar apenas pelo nome da rua
  if (suggestions.length === 0 && detectedNumber) {
    const streetOnly = trimmed.replace(new RegExp(`[,\\s]*${detectedNumber}\\b`, "i"), "").trim();
    if (streetOnly.length >= 3 && streetOnly !== trimmed) {
      suggestions = await searchAddressSuggestions(streetOnly, {
        signal: options.signal,
        limit: 3,
        userNumber: detectedNumber,
      });
    }
  }

  if (suggestions.length === 0) {
    throw new MapboxServiceError(
      "ADDRESS_NOT_FOUND",
      "Não foi possível localizar este endereço em Primavera do Leste - MT. Confira a rua, o número e o bairro ou selecione o ponto no mapa."
    );
  }

  const bestMatch = suggestions[0];
  if (!bestMatch.isValidPrimavera) {
    throw new MapboxServiceError(
      "OUTSIDE_CITY",
      "O endereço encontrado pertence a outro município. Apenas Primavera do Leste - MT é aceito."
    );
  }

  return bestMatch;
}

/**
 * 3. GEOCODIFICAÇÃO REVERSA (Reverse Geocoding v6 + Fallback Resiliente)
 */
export async function reverseGeocode(
  latitude: number,
  longitude: number,
  options: { signal?: AbortSignal } = {}
): Promise<MapboxParsedAddress> {
  if (!isValidCoordinate(latitude, longitude)) {
    throw new MapboxServiceError(
      "INVALID_COORDINATES",
      `Coordenadas geográficas inválidas: lat ${latitude}, lng ${longitude}`
    );
  }

  // 1. Google Maps Reverse Geocoding como provedor principal
  const googleReverse = await fetchGoogleReverseGeocode(latitude, longitude, options.signal);
  if (googleReverse) {
    return googleReverse;
  }

  const token = hasMapboxToken() ? assertMapboxToken() : "";

  if (token) {
    const url = new URL(MAPBOX_GEOCODE_REVERSE_URL);
    url.searchParams.set("longitude", longitude.toString());
    url.searchParams.set("latitude", latitude.toString());
    url.searchParams.set("access_token", token);
    url.searchParams.set("country", "br");
    url.searchParams.set("language", "pt");
    url.searchParams.set("types", "address,street,neighborhood,place");

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), MAPBOX_REQUEST_TIMEOUT_MS);
      const activeSignal = options.signal || controller.signal;

      const response = await fetch(url.toString(), {
        signal: activeSignal,
        headers: { Accept: "application/json" },
      });

      clearTimeout(timeoutId);

      if (response.ok) {
        const data = (await response.json()) as MapboxGeocodeResponse;
        if (data.features && data.features.length > 0) {
          return parseMapboxFeature(data.features[0]);
        }
      }
    } catch (error: any) {
      if (error?.name === "AbortError") {
        throw new MapboxServiceError(
          "NETWORK_ERROR",
          "Geocodificação reversa cancelada."
        );
      }
      console.warn("[reverseGeocode] Mapbox falhou, tentando fallback Nominatim:", error);
    }
  }

  // Fallback via Nominatim Reverse
  try {
    const nomUrl = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${latitude}&lon=${longitude}&addressdetails=1`;
    const nomRes = await fetch(nomUrl, {
      signal: options.signal,
      headers: { "Accept-Language": "pt-BR" },
    });
    if (nomRes.ok) {
      const item = await nomRes.json();
      if (item && item.address) {
        const addr = item.address;
        const road = addr.road || addr.pedestrian || addr.suburb || (item.display_name ? item.display_name.split(",")[0] : "");
        const suburb = addr.suburb || addr.neighbourhood || addr.city_district || "";
        const hNum = addr.house_number || "";
        const cat = detectLocationCategory(road || item.display_name, item.display_name, item.type);
        const fullAddress = `${road || "Rua Local"}${hNum ? ", " + hNum : ""}${suburb ? ", " + suburb : ""}, Primavera do Leste - MT`;

        return {
          fullAddress,
          street: road || "Rua Local",
          number: hNum,
          neighborhood: suburb,
          city: "Primavera do Leste",
          state: "Mato Grosso",
          stateCode: "MT",
          country: "Brasil",
          postalCode: addr.postcode || "",
          coordinates: { latitude, longitude },
          lngLat: [longitude, latitude],
          mapboxId: `osm-rev-${item.place_id || item.osm_id || Math.random().toString(36).substring(7)}`,
          featureType: "address",
          isValidPrimavera: isWithinPrimaveraBounds(latitude, longitude),
          placeCategory: cat.type,
          placeCategoryLabel: cat.badge,
        };
      }
    }
  } catch (nomErr) {
    console.warn("[reverseGeocode] Falha também no fallback Nominatim:", nomErr);
  }

  // Fallback gracioso com formato legível por coordenadas
  return {
    fullAddress: `Ponto no Mapa (${latitude.toFixed(5)}, ${longitude.toFixed(5)}), Primavera do Leste - MT`,
    street: "Ponto no Mapa",
    number: "",
    neighborhood: "",
    city: "Primavera do Leste",
    state: "Mato Grosso",
    stateCode: "MT",
    country: "Brasil",
    postalCode: "",
    coordinates: { latitude, longitude },
    lngLat: [longitude, latitude],
    mapboxId: `coord-${latitude}-${longitude}`,
    featureType: "coordinate",
    isValidPrimavera: isWithinPrimaveraBounds(latitude, longitude),
    placeCategory: "other",
    placeCategoryLabel: "Ponto Selecionado",
  };
}

/**
 * Fallback de rota viária utilizando OpenStreetMap / OSRM
 */
async function fetchOSRMRouteFallback(
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number },
  profile: RouteProfile = "driving",
  signal?: AbortSignal
): Promise<MapboxRouteResult | null> {
  try {
    const osrmProfile = profile === "cycling" ? "bike" : profile === "walking" ? "foot" : "driving";
    const osrmUrl = `https://router.project-osrm.org/route/v1/${osrmProfile}/${origin.lng},${origin.lat};${destination.lng},${destination.lat}?overview=full&geometries=geojson`;
    const res = await fetch(osrmUrl, { signal });
    if (res.ok) {
      const data = await res.json();
      if (data?.routes && data.routes.length > 0) {
        const route = data.routes[0];
        const distanceMeters = Number(route.distance) || 0;
        const durationSeconds = Number(route.duration) || 0;
        const coords = Array.isArray(route.geometry?.coordinates)
          ? (route.geometry.coordinates.map(([lon, lat]: [number, number]) => [lat, lon]) as [number, number][])
          : [];
        return {
          distanceMeters,
          distanceKm: Number((distanceMeters / 1000).toFixed(2)),
          durationSeconds,
          durationMin: durationSeconds / 60,
          geometry: coords,
          profile,
        };
      }
    }
  } catch (err) {
    console.warn("[OSRMRouteFallback] Erro no cálculo OSRM:", err);
  }
  return null;
}

/**
 * Fallback geodésico calibrado para a malha urbana de Primavera do Leste
 */
function calculateHaversineFallback(
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number },
  profile: RouteProfile = "driving"
): MapboxRouteResult {
  const R = 6371;
  const dLat = ((destination.lat - origin.lat) * Math.PI) / 180;
  const dLon = ((destination.lng - origin.lng) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((origin.lat * Math.PI) / 180) *
    Math.cos((destination.lat * Math.PI) / 180) *
    Math.sin(dLon / 2) *
    Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const rawDistKm = R * c;
  const gridDistKm = Math.max(0.5, Number((rawDistKm * 1.25).toFixed(2)));
  const distanceMeters = gridDistKm * 1000;
  const durationMin = (gridDistKm / 28) * 60;

  return {
    distanceMeters,
    distanceKm: gridDistKm,
    durationSeconds: durationMin * 60,
    durationMin,
    geometry: [
      [origin.lat, origin.lng],
      [destination.lat, destination.lng],
    ],
    profile,
  };
}

/**
 * 4. CÁLCULO DE ROTA OFICIAL (Mapbox Directions API v5 com Fallback OSRM/OSM)
 */
export async function calculateRoute(
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number },
  options: RouteProfile | {
    profile?: RouteProfile;
    signal?: AbortSignal;
  } = {}
): Promise<MapboxRouteResult> {
  if (!isValidCoordinate(origin.lat, origin.lng)) {
    throw new MapboxServiceError(
      "INVALID_COORDINATES",
      "Coordenadas de origem inválidas para cálculo de rota."
    );
  }
  if (!isValidCoordinate(destination.lat, destination.lng)) {
    throw new MapboxServiceError(
      "INVALID_COORDINATES",
      "Coordenadas de destino inválidas para cálculo de rota."
    );
  }

  const profile: RouteProfile =
    typeof options === "string"
      ? options
      : options?.profile || "driving";
  const activeSignal =
    typeof options === "object" && options?.signal
      ? options.signal
      : undefined;

  // 1. Google Maps DirectionsService como provedor principal
  const googleRoute = await fetchGoogleDirectionsRoute(origin, destination, profile);
  if (googleRoute) {
    return googleRoute;
  }

  const token = hasMapboxToken() ? assertMapboxToken() : "";

  // Se não houver token configurado, vai direto para OSRM
  if (!token) {
    const osrmRes = await fetchOSRMRouteFallback(origin, destination, profile, activeSignal);
    return osrmRes || calculateHaversineFallback(origin, destination, profile);
  }

  const mapboxProfile =
    profile === "cycling"
      ? "cycling"
      : profile === "walking"
        ? "walking"
        : "driving";

  // ORDEM ESTRITA MAPBOX: {origem_lng},{origem_lat};{destino_lng},{destino_lat}
  const coordinatesParam = `${origin.lng},${origin.lat};${destination.lng},${destination.lat}`;
  const url = new URL(`${MAPBOX_DIRECTIONS_URL}/mapbox/${mapboxProfile}/${coordinatesParam}`);
  url.searchParams.set("access_token", token);
  url.searchParams.set("geometries", "geojson");
  url.searchParams.set("overview", "full");
  url.searchParams.set("steps", "false");
  url.searchParams.set("alternatives", "false");

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), MAPBOX_REQUEST_TIMEOUT_MS);
    const effSignal = activeSignal || controller.signal;

    const response = await fetch(url.toString(), {
      signal: effSignal,
      headers: { Accept: "application/json" },
    });

    clearTimeout(timeoutId);

    if (response.ok) {
      const data = await response.json();
      if (data?.routes && data.routes.length > 0) {
        const route = data.routes[0];
        const distanceMeters = Number(route.distance);
        if (Number.isFinite(distanceMeters) && distanceMeters >= 0) {
          const distanceKm = Number((distanceMeters / 1000).toFixed(2));
          const durationSeconds = Number(route.duration) || 0;
          const durationMin = durationSeconds / 60;
          const leafletGeometry: [number, number][] = Array.isArray(route.geometry?.coordinates)
            ? (route.geometry.coordinates.map(([lon, lat]: [number, number]) => [lat, lon]) as [number, number][])
            : [];

          return {
            distanceMeters,
            distanceKm,
            durationSeconds,
            durationMin,
            geometry: leafletGeometry,
            profile,
          };
        }
      }
    }

    console.warn(`[calculateRoute] Mapbox retornou status ${response.status}, ativando OSRM...`);
    const osrmFallback = await fetchOSRMRouteFallback(origin, destination, profile, activeSignal);
    if (osrmFallback) return osrmFallback;
  } catch (err: any) {
    if (err?.name === "AbortError") {
      throw new MapboxServiceError("NETWORK_ERROR", "Cálculo de rota cancelado.");
    }
    console.warn("[calculateRoute] Mapbox falhou, tentando fallback OSRM:", err);
    const osrmFallback = await fetchOSRMRouteFallback(origin, destination, profile, activeSignal);
    if (osrmFallback) return osrmFallback;
  }

  // Fallback seguro final: malha viária geodésica calibrada
  return calculateHaversineFallback(origin, destination, profile);
}

/**
 * 5. CÁLCULO DE MATRIZ DE DISTÂNCIAS (Mapbox Matrix API v5)
 */
export async function calculateDistanceMatrix(
  origins: { lat: number; lng: number }[],
  destinations: { lat: number; lng: number }[],
  options: {
    profile?: RouteProfile;
    signal?: AbortSignal;
  } = {}
): Promise<{ distancesKm: number[][]; durationsMin: number[][] }> {
  const token = assertMapboxToken();

  const allPoints = [...origins, ...destinations];
  const coordsParam = allPoints.map((p) => `${p.lng},${p.lat}`).join(";");
  const originsIndexes = origins.map((_, i) => i).join(";");
  const destinationsIndexes = destinations.map((_, i) => origins.length + i).join(";");

  const profile = options.profile || "driving";
  const url = new URL(`${MAPBOX_MATRIX_URL}/${profile}/${coordsParam}`);
  url.searchParams.set("access_token", token);
  url.searchParams.set("sources", originsIndexes);
  url.searchParams.set("destinations", destinationsIndexes);
  url.searchParams.set("annotations", "distance,duration");

  const response = await fetch(url.toString(), {
    signal: options.signal,
    headers: { Accept: "application/json" },
  });

  if (!response.ok) {
    throw new MapboxServiceError(
      "MAPBOX_API_ERROR",
      `Erro na Matrix API Mapbox: ${response.statusText}`
    );
  }

  const data = await response.json();
  const distancesMeters: number[][] = data.distances || [];
  const durationsSec: number[][] = data.durations || [];

  const distancesKm = distancesMeters.map((row) =>
    row.map((meters) => (meters != null ? meters / 1000 : 0))
  );
  const durationsMin = durationsSec.map((row) =>
    row.map((sec) => (sec != null ? sec / 60 : 0))
  );

  return { distancesKm, durationsMin };
}

export interface MapboxMultiStopRouteLeg {
  fromIndex: number;
  toIndex: number;
  distanceMeters: number;
  distanceKm: number;
  durationSeconds: number;
  durationMin: number;
}

export interface MapboxMultiStopRouteResult {
  totalDistanceMeters: number;
  totalDistanceKm: number;
  totalDurationSeconds: number;
  totalDurationMin: number;
  legs: MapboxMultiStopRouteLeg[];
  geometry: [number, number][];
  profile: RouteProfile;
}

function haversineDistanceKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lng - a.lng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) *
    Math.cos((b.lat * Math.PI) / 180) *
    Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

/**
 * Rota multi-paradas via Google Maps DirectionsService (respeita malha urbana, curvas e mão de direção)
 */
async function fetchGoogleDirectionsMultiStopRoute(
  origin: { lat: number; lng: number },
  destinations: { lat: number; lng: number }[],
  profile: RouteProfile
): Promise<MapboxMultiStopRouteResult | null> {
  if (typeof window === "undefined" || destinations.length === 0) return null;
  try {
    const maps = await loadGoogleMapsApi();
    if (!maps?.DirectionsService) return null;

    const travelMode =
      profile === "cycling"
        ? maps.TravelMode?.BICYCLING || "BICYCLING"
        : profile === "walking"
          ? maps.TravelMode?.WALKING || "WALKING"
          : maps.TravelMode?.DRIVING || "DRIVING";

    const finalDestination = destinations[destinations.length - 1];
    const intermediateWaypoints = destinations.slice(0, -1).map((pt) => ({
      location: { lat: pt.lat, lng: pt.lng },
      stopover: true,
    }));

    const directionsService = new maps.DirectionsService();
    const result: any = await new Promise((resolve) => {
      directionsService.route(
        {
          origin: { lat: origin.lat, lng: origin.lng },
          destination: { lat: finalDestination.lat, lng: finalDestination.lng },
          waypoints: intermediateWaypoints,
          optimizeWaypoints: false,
          travelMode,
        },
        (res: any, status: string) => {
          if (status === "OK" && res?.routes?.length > 0) {
            resolve(res);
          } else {
            resolve(null);
          }
        }
      );
    });

    if (!result?.routes?.[0]?.legs?.length) return null;
    const route = result.routes[0];
    const rawLegs = route.legs;
    let totalDistanceMeters = 0;
    let totalDurationSeconds = 0;

    const legs: MapboxMultiStopRouteLeg[] = rawLegs.map((leg: any, idx: number) => {
      const distMeters = Number(leg?.distance?.value) || 0;
      const durSec = Number(leg?.duration?.value) || 0;
      totalDistanceMeters += distMeters;
      totalDurationSeconds += durSec;
      return {
        fromIndex: idx,
        toIndex: idx + 1,
        distanceMeters: distMeters,
        distanceKm: distMeters / 1000,
        durationSeconds: durSec,
        durationMin: durSec / 60,
      };
    });

    if (!Number.isFinite(totalDistanceMeters) || totalDistanceMeters <= 0) return null;

    const geometry: [number, number][] = Array.isArray(route.overview_path)
      ? route.overview_path.map((pt: any) => [
        typeof pt.lat === "function" ? pt.lat() : Number(pt.lat),
        typeof pt.lng === "function" ? pt.lng() : Number(pt.lng),
      ])
      : [];

    return {
      totalDistanceMeters,
      totalDistanceKm: totalDistanceMeters / 1000,
      totalDurationSeconds,
      totalDurationMin: totalDurationSeconds / 60,
      legs,
      geometry,
      profile,
    };
  } catch {
    return null;
  }
}

/**
 * Fallback de rota multi-paradas via OSRM (respeita vias reais e curvas)
 */
async function fetchOSRMMultiStopFallback(
  origin: { lat: number; lng: number },
  destinations: { lat: number; lng: number }[],
  profile: RouteProfile = "driving",
  signal?: AbortSignal
): Promise<MapboxMultiStopRouteResult | null> {
  try {
    const osrmProfile = profile === "cycling" ? "bike" : profile === "walking" ? "foot" : "driving";
    const waypoints = [origin, ...destinations];
    const coordsParam = waypoints.map((pt) => `${pt.lng},${pt.lat}`).join(";");
    const osrmUrl = `https://router.project-osrm.org/route/v1/${osrmProfile}/${coordsParam}?overview=full&geometries=geojson`;
    const res = await fetch(osrmUrl, { signal });
    if (!res.ok) return null;

    const data = await res.json();
    const route = data?.routes?.[0];
    if (!route) return null;

    const totalDistanceMeters = Number(route.distance) || 0;
    const totalDurationSeconds = Number(route.duration) || 0;
    if (!Number.isFinite(totalDistanceMeters) || totalDistanceMeters <= 0) return null;

    const rawLegs = Array.isArray(route.legs) ? route.legs : [];
    const legs: MapboxMultiStopRouteLeg[] = destinations.map((_, idx) => {
      const legData = rawLegs[idx];
      const legDistMeters = legData ? Number(legData.distance) || 0 : 0;
      const legDurSec = legData ? Number(legData.duration) || 0 : 0;
      return {
        fromIndex: idx,
        toIndex: idx + 1,
        distanceMeters: legDistMeters,
        distanceKm: legDistMeters / 1000,
        durationSeconds: legDurSec,
        durationMin: legDurSec / 60,
      };
    });

    const geometry: [number, number][] = Array.isArray(route.geometry?.coordinates)
      ? (route.geometry.coordinates.map(([lon, lat]: [number, number]) => [lat, lon]) as [number, number][])
      : [];

    return {
      totalDistanceMeters,
      totalDistanceKm: totalDistanceMeters / 1000,
      totalDurationSeconds,
      totalDurationMin: totalDurationSeconds / 60,
      legs,
      geometry,
      profile,
    };
  } catch {
    return null;
  }
}

/**
 * 6. CÁLCULO DE ROTA MULTI-PARADAS UNIFICADA (Google Directions -> Mapbox Directions -> OSRM)
 * Calcula a operação inteira como UMA ÚNICA ROTA: Loja -> Parada 1 -> Parada 2 -> ... -> Parada N
 */
export async function calculateMultiStopRoute(
  origin: { lat: number; lng: number },
  destinations: { lat: number; lng: number }[],
  options: {
    profile?: RouteProfile;
    signal?: AbortSignal;
  } = {}
): Promise<MapboxMultiStopRouteResult> {
  const profile = options.profile || "driving";
  const mapboxProfile =
    profile === "cycling"
      ? "cycling"
      : profile === "walking"
        ? "walking"
        : "driving";

  if (!isValidCoordinate(origin.lat, origin.lng)) {
    throw new MapboxServiceError(
      "INVALID_COORDINATES",
      "Coordenadas da loja inválidas para cálculo de rota."
    );
  }

  if (!destinations || destinations.length === 0) {
    throw new MapboxServiceError(
      "INVALID_COORDINATES",
      "Pelo menos uma parada válida é necessária."
    );
  }

  for (let i = 0; i < destinations.length; i++) {
    const dest = destinations[i];
    if (!isValidCoordinate(dest.lat, dest.lng)) {
      throw new MapboxServiceError(
        "INVALID_COORDINATES",
        `Coordenadas da parada ${i + 1} são inválidas.`
      );
    }
  }

  // 1. Google Maps DirectionsService como provedor principal (respeita vias reais, curvas e perímetro urbano)
  const googleMultiRoute = await fetchGoogleDirectionsMultiStopRoute(origin, destinations, profile);
  if (googleMultiRoute) {
    return googleMultiRoute;
  }

  const waypoints = [origin, ...destinations];
  const coordinatesParam = waypoints
    .map((pt) => `${pt.lng},${pt.lat}`)
    .join(";");

  try {
    const token = hasMapboxToken() ? assertMapboxToken() : "";
    if (!token) {
      const osrmRes = await fetchOSRMMultiStopFallback(origin, destinations, profile, options.signal);
      if (osrmRes) return osrmRes;
      throw new MapboxServiceError("AUTH_ERROR", "Token Mapbox ausente e OSRM indisponível.");
    }

    const url = new URL(
      `${MAPBOX_DIRECTIONS_URL}/mapbox/${mapboxProfile}/${coordinatesParam}`
    );
    url.searchParams.set("access_token", token);
    url.searchParams.set("geometries", "geojson");
    url.searchParams.set("overview", "full");
    url.searchParams.set("steps", "false");
    url.searchParams.set("alternatives", "false");

    const controller = new AbortController();
    const timeoutId = setTimeout(
      () => controller.abort(),
      MAPBOX_REQUEST_TIMEOUT_MS
    );
    const activeSignal = options.signal || controller.signal;

    const response = await fetch(url.toString(), {
      signal: activeSignal,
      headers: { Accept: "application/json" },
    });

    clearTimeout(timeoutId);

    if (response.status === 401 || response.status === 403) {
      throw new MapboxServiceError(
        "AUTH_ERROR",
        "Chave de acesso da Mapbox não autorizada."
      );
    }
    if (response.status === 429) {
      throw new MapboxServiceError(
        "RATE_LIMIT",
        "Limite de requisições atingido na Mapbox."
      );
    }
    if (!response.ok) {
      throw new MapboxServiceError(
        "MAPBOX_API_ERROR",
        `Erro no cálculo de rota multi-paradas (${response.status})`
      );
    }

    const data = await response.json();
    if (data.code === "NoRoute" || !data.routes || data.routes.length === 0) {
      throw new MapboxServiceError(
        "ROUTE_NOT_FOUND",
        "Não foi possível encontrar uma rota transitável conectando todas as paradas."
      );
    }

    const route = data.routes[0];
    const rawTotalMeters = Number(route.distance);
    if (!Number.isFinite(rawTotalMeters) || rawTotalMeters < 0) {
      throw new MapboxServiceError(
        "MAPBOX_API_ERROR",
        "Distância total retornada pela Mapbox é inválida."
      );
    }

    const totalDistanceMeters = rawTotalMeters;
    const totalDistanceKm = totalDistanceMeters / 1000;
    const totalDurationSeconds = Number(route.duration) || 0;
    const totalDurationMin = totalDurationSeconds / 60;

    const rawLegs = Array.isArray(route.legs) ? route.legs : [];
    const legs: MapboxMultiStopRouteLeg[] = [];

    for (let i = 0; i < destinations.length; i++) {
      const legData = rawLegs[i];
      const legDistMeters = legData ? Number(legData.distance) || 0 : 0;
      const legDurSec = legData ? Number(legData.duration) || 0 : 0;

      legs.push({
        fromIndex: i,
        toIndex: i + 1,
        distanceMeters: legDistMeters,
        distanceKm: legDistMeters / 1000,
        durationSeconds: legDurSec,
        durationMin: legDurSec / 60,
      });
    }

    const leafletGeometry: [number, number][] = Array.isArray(
      route.geometry?.coordinates
    )
      ? route.geometry.coordinates.map(([lon, lat]: [number, number]) => [
        lat,
        lon,
      ])
      : [];

    return {
      totalDistanceMeters,
      totalDistanceKm,
      totalDurationSeconds,
      totalDurationMin,
      legs,
      geometry: leafletGeometry,
      profile,
    };
  } catch (error: any) {
    if (error?.name === "AbortError") {
      throw new MapboxServiceError("NETWORK_ERROR", "Cálculo de rota cancelado.");
    }

    const osrmFallback = await fetchOSRMMultiStopFallback(origin, destinations, profile, options.signal);
    if (osrmFallback) {
      return osrmFallback;
    }

    console.warn(
      "[Mapbox] Fallback viário geodésico (fator 1.30) acionado para rota multi-entregas:",
      error
    );

    let fallbackTotalKm = 0;
    const fallbackLegs: MapboxMultiStopRouteLeg[] = [];
    const points = [origin, ...destinations];

    for (let i = 0; i < destinations.length; i++) {
      const pFrom = points[i];
      const pTo = points[i + 1];
      const legKm = Math.max(0.5, Number((haversineDistanceKm(pFrom, pTo) * 1.30).toFixed(2)));
      fallbackTotalKm += legKm;
      const legMin = (legKm / 25) * 60;

      fallbackLegs.push({
        fromIndex: i,
        toIndex: i + 1,
        distanceMeters: legKm * 1000,
        distanceKm: legKm,
        durationSeconds: legMin * 60,
        durationMin: legMin,
      });
    }

    return {
      totalDistanceMeters: fallbackTotalKm * 1000,
      totalDistanceKm: fallbackTotalKm,
      totalDurationSeconds: (fallbackTotalKm / 25) * 3600,
      totalDurationMin: (fallbackTotalKm / 25) * 60,
      legs: fallbackLegs,
      geometry: points.map((p) => [p.lat, p.lng]),
      profile,
    };
  }
}

