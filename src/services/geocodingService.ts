export {
  PRIMAVERA_DO_LESTE,
  MAPBOX_ACCESS_TOKEN,
  hasMapboxToken,
} from "@/config/mapbox";

export {
  normalizePrimaveraAddressQuery,
  searchAddressSuggestions,
  geocodeAddress,
  reverseGeocode,
  calculateRoute,
  calculateMultiStopRoute,
  detectLocationCategory,
  extractHouseNumber,
  isWithinPrimaveraBounds,
  type MapboxParsedAddress,
  type MapboxRouteResult,
  type MapboxMultiStopRouteResult,
  type LocationCategoryInfo,
} from "@/services/mapbox";
