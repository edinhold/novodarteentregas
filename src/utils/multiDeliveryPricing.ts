import type { DeliveryPricingConfig } from "./deliveryPricing";

export const MAX_MULTI_DELIVERY_STOPS = 10;

export interface MultiDeliveryPricingConfig extends DeliveryPricingConfig {
  /** Valor opcional cobrado por cada parada extra além da primeira (R$). Se 0 ou vazio, cobra apenas Saída + KM. */
  multi_stop_extra_fee?: number | string | null;
}

export interface MultiDeliveryLegBreakdown {
  order: number;
  label: string;
  distanceKm: number;
  kmCost: number;
  stopTotal: number;
}

export interface MultiDeliveryPriceResult {
  baseFee: number;
  feePerKm: number;
  effectiveKm: number;
  kmCost: number;
  stopsCount: number;
  extraStopsCount: number;
  extraStopFee: number;
  extraStopsCost: number;
  totalCost: number;
  isDynamic: boolean;
  isCalculated: boolean;
  legs: MultiDeliveryLegBreakdown[];
}

const roundMoney2 = (val: number): number => Math.round((Number(val) + Number.EPSILON) * 100) / 100;

/**
 * Lê as tarifas exclusivas da modalidade de múltiplas entregas sem alterar a lógica de entregas simples.
 */
export function getMultiDeliveryRates(config?: MultiDeliveryPricingConfig | null) {
  const baseFeeRaw = Number(config?.base_fee ?? 5.30);
  const baseFee = Number.isFinite(baseFeeRaw) && baseFeeRaw >= 0 ? baseFeeRaw : 5.30;

  const regularFeeRaw = Number(config?.fee_per_km ?? 1.70);
  const regularFee = Number.isFinite(regularFeeRaw) && regularFeeRaw >= 0 ? regularFeeRaw : 1.70;

  const isDynamic = Boolean(config?.dynamic_pricing_enabled);
  const dynamicFeeRaw = Number(config?.dynamic_fee_per_km ?? 0);
  const feePerKm = isDynamic && Number.isFinite(dynamicFeeRaw) && dynamicFeeRaw > 0 ? dynamicFeeRaw : regularFee;

  const minKmRaw = Number(config?.min_km ?? 0);
  const minKm = Number.isFinite(minKmRaw) && minKmRaw > 0 ? minKmRaw : 0;
  const roundKmUp = Boolean(config?.round_km_up ?? false);

  const extraStopFeeRaw = Number(config?.multi_stop_extra_fee ?? 0);
  const extraStopFee = Number.isFinite(extraStopFeeRaw) && extraStopFeeRaw > 0 ? roundMoney2(extraStopFeeRaw) : 0;

  return {
    baseFee: roundMoney2(baseFee),
    feePerKm: roundMoney2(feePerKm),
    minKm,
    roundKmUp,
    isDynamic,
    extraStopFee,
  };
}

/**
 * Calcula o preço exclusivo para múltiplas entregas (até 10 paradas) em rota encadeada:
 * valor_total = taxa_saida + (distance_km * valor_por_km) + ((qtd_paradas - 1) * valor_parada_extra)
 */
export function calculateMultiDeliveryPrice(params: {
  legsDistanceKm: number[];
  config?: MultiDeliveryPricingConfig | null;
  manualDistanceKm?: number | null;
  isCalculated?: boolean;
}): MultiDeliveryPriceResult {
  const { legsDistanceKm, config, manualDistanceKm = null, isCalculated = true } = params;
  const { baseFee, feePerKm, minKm, roundKmUp, isDynamic, extraStopFee } = getMultiDeliveryRates(config);

  const clampedLegs = (Array.isArray(legsDistanceKm) ? legsDistanceKm : [])
    .slice(0, MAX_MULTI_DELIVERY_STOPS)
    .map((km) => (Number.isFinite(Number(km)) && Number(km) > 0 ? Number(Number(km).toFixed(1)) : 0));

  const stopsCount = Math.max(1, clampedLegs.length);
  const extraStopsCount = Math.max(0, stopsCount - 1);

  const chainedSumKm = clampedLegs.reduce((acc, km) => acc + km, 0);
  const isManual = manualDistanceKm != null && Number(manualDistanceKm) > 0;
  const rawTotalKm = isManual ? Number(Number(manualDistanceKm).toFixed(1)) : Number(chainedSumKm.toFixed(1));

  let effectiveKm = rawTotalKm;
  if (roundKmUp && effectiveKm > 0) {
    effectiveKm = Math.ceil(effectiveKm);
  } else if (effectiveKm > 0) {
    effectiveKm = Number(effectiveKm.toFixed(1));
  }
  if (minKm > 0 && effectiveKm < minKm) {
    effectiveKm = minKm;
  }

  const kmCost = roundMoney2(effectiveKm * feePerKm);
  const extraStopsCost = roundMoney2(extraStopsCount * extraStopFee);
  const totalCost = roundMoney2(baseFee + kmCost + extraStopsCost);

  // Distribui os trechos para exibição transparente mantendo a soma exata
  let allocatedKmCost = 0;
  const legs: MultiDeliveryLegBreakdown[] = clampedLegs.map((legKm, idx) => {
    const order = idx + 1;
    const isLast = idx === clampedLegs.length - 1;
    const legKmCost = isLast
      ? Math.max(0, roundMoney2(kmCost - allocatedKmCost))
      : roundMoney2(legKm * feePerKm);
    allocatedKmCost = roundMoney2(allocatedKmCost + legKmCost);

    const stopExtra = order > 1 ? extraStopFee : 0;
    const stopTotal = roundMoney2((order === 1 ? baseFee : 0) + legKmCost + stopExtra);

    return {
      order,
      label: order === 1 ? "Loja → Destino 1" : `Destino ${order - 1} → ${order}`,
      distanceKm: legKm,
      kmCost: legKmCost,
      stopTotal,
    };
  });

  return {
    baseFee,
    feePerKm,
    effectiveKm,
    kmCost,
    stopsCount,
    extraStopsCount,
    extraStopFee,
    extraStopsCost,
    totalCost,
    isDynamic,
    isCalculated: isCalculated && (isManual || chainedSumKm > 0),
    legs,
  };
}
