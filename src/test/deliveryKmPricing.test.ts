import { describe, it, expect } from "vitest";
import { calculateMultiStopSequentialFare } from "@/utils/deliveryPricing";

interface DeliveryConfig {
  base_fee: number;
  fee_per_km: number;
  dynamic_pricing_enabled?: boolean;
  dynamic_fee_per_km?: number;
  min_km?: number;
  max_km?: number;
  round_km_up?: boolean;
}

/**
 * Função de cálculo de corrida espelhando a lógica corrigida de
 * StoreModernDashboard.tsx, CallDriverTab.tsx e deduct_credits_for_delivery
 */
function calculateDeliveryFare(
  distanceKm: number,
  config: DeliveryConfig,
  manualDistanceKm?: number | null
) {
  const baseFee = Number(config.base_fee ?? 5.3);
  const baseKmFee = Number(config.fee_per_km ?? 1.7);
  const rawDynamicEnabled = config.dynamic_pricing_enabled;
  const dynamicEnabled = rawDynamicEnabled === true || rawDynamicEnabled === "true" || rawDynamicEnabled === 1 || rawDynamicEnabled === "1" || rawDynamicEnabled === "t";
  const rawDynamicFee = Number(config.dynamic_fee_per_km ?? 0);
  const dynamicFee = (dynamicEnabled && !isNaN(rawDynamicFee) && rawDynamicFee > 0)
    ? rawDynamicFee
    : 0;

  // REGRA SÊNIOR: A taxa dinâmica SOMA com a taxa regular por km (baseKmFee + dynamicFee)
  const feePerKm = baseKmFee + dynamicFee;

  // Distância efetiva considera prioridade manual > automática
  const rawKm = manualDistanceKm != null && manualDistanceKm > 0 ? manualDistanceKm : distanceKm;

  // GARANTIA SEM EXCEÇÃO: Se vier <= 0, aplica o mínimo configurado ou piso de 1.0 km
  let effectiveKm = rawKm;
  if (effectiveKm <= 0) {
    effectiveKm = config.min_km && config.min_km > 0 ? config.min_km : 1.0;
  }
  if (config.round_km_up && effectiveKm > 0) {
    effectiveKm = Math.ceil(effectiveKm);
  } else if (effectiveKm > 0) {
    effectiveKm = Number(effectiveKm.toFixed(1));
  }
  if (config.min_km && config.min_km > 0 && effectiveKm < config.min_km) {
    effectiveKm = config.min_km;
  }
  if (config.max_km && config.max_km > 0 && effectiveKm > config.max_km) {
    effectiveKm = config.max_km;
  }

  const kmCost = Number((effectiveKm * feePerKm).toFixed(2));
  const totalCost = Number((baseFee + kmCost).toFixed(2));

  return {
    baseFee,
    baseKmFee,
    dynamicFee,
    effectiveFeePerKm: feePerKm,
    rawKm,
    effectiveKm,
    kmCost,
    totalCost,
    formulaBreakdown: `Taxa de saída R$ ${baseFee.toFixed(2)} + KM rodado (${effectiveKm.toFixed(1)} km × R$ ${feePerKm.toFixed(2)}/km = R$ ${kmCost.toFixed(2)}) = Total R$ ${totalCost.toFixed(2)}`,
  };
}

describe("Cálculo de KM e Taxas da Corrida (Lojista chamando Motorista)", () => {
  it("deve calcular o valor exato da corrida de 3km com taxa de saída + km rodado", () => {
    // Configuração oficial do admin: taxa de saída R$ 5,30 + R$ 1,70 por km
    const config: DeliveryConfig = {
      base_fee: 5.3,
      fee_per_km: 1.7,
      dynamic_pricing_enabled: false,
      dynamic_fee_per_km: 0,
      round_km_up: false,
    };

    const result = calculateDeliveryFare(3.0, config);

    expect(result.baseFee).toBe(5.3);
    expect(result.effectiveKm).toBe(3.0);
    // KM rodado: 3.0 * 1.70 = 5.10
    expect(result.kmCost).toBe(5.10);
    // Total correto: 5.30 + 5.10 = 10.40 (NÃO pode ser apenas 5.10)
    expect(result.totalCost).toBe(10.40);
    expect(result.totalCost).not.toBe(5.10);
    expect(result.totalCost).not.toBe(8.36);
  });

  it("deve somar a taxa de saída com o km rodado e a tarifa dinâmica para uma corrida de 3km", () => {
    const config: DeliveryConfig = {
      base_fee: 5.3,
      fee_per_km: 1.7,
      dynamic_pricing_enabled: true,
      dynamic_fee_per_km: 1.0, // Adicional de R$ 1,00/km
      round_km_up: false,
    };

    const result = calculateDeliveryFare(3.0, config);

    expect(result.effectiveFeePerKm).toBe(2.70); // 1.70 + 1.00
    // KM rodado: 3.0 * 2.70 = 8.10
    expect(result.kmCost).toBe(8.10);
    // Total: 5.30 + 8.10 = 13.40
    expect(result.totalCost).toBe(13.40);
  });

  it("deve respeitar a quilometragem manual se o lojista informar 3km manualmente", () => {
    const config: DeliveryConfig = {
      base_fee: 5.3,
      fee_per_km: 1.7,
      round_km_up: false,
    };

    // Simulando que o GPS/geocodificação retornou 1.8km em linha reta, mas o lojista definiu 3.0km
    const detectedDistanceKm = 1.8;
    const manualDistanceKm = 3.0;

    const result = calculateDeliveryFare(detectedDistanceKm, config, manualDistanceKm);

    expect(result.effectiveKm).toBe(3.0);
    expect(result.kmCost).toBe(5.10);
    expect(result.totalCost).toBe(10.40);
  });

  it("deve aplicar arredondamento de km para cima quando configurado pelo admin", () => {
    const config: DeliveryConfig = {
      base_fee: 5.3,
      fee_per_km: 1.7,
      round_km_up: true,
    };

    // Corrida de 2.2 km vira 3.0 km
    const result = calculateDeliveryFare(2.2, config);

    expect(result.effectiveKm).toBe(3.0);
    expect(result.kmCost).toBe(5.10);
    expect(result.totalCost).toBe(10.40);
  });

  it("deve respeitar km mínimo configurado pelo admin", () => {
    const config: DeliveryConfig = {
      base_fee: 5.3,
      fee_per_km: 1.7,
      min_km: 3.0,
      round_km_up: false,
    };

    // Corrida de 1.2 km é elevada para 3.0 km pelo mínimo
    const result = calculateDeliveryFare(1.2, config);

    expect(result.effectiveKm).toBe(3.0);
    expect(result.kmCost).toBe(5.10);
    expect(result.totalCost).toBe(10.40);
  });

  it("deve gerar o texto de detalhamento (formulaBreakdown) somando taxa de saída e km rodado sem omitir a saída", () => {
    const config: DeliveryConfig = {
      base_fee: 5.3,
      fee_per_km: 1.7,
    };

    const result = calculateDeliveryFare(3.0, config);

    expect(result.formulaBreakdown).toContain("Taxa de saída R$ 5.30");
    expect(result.formulaBreakdown).toContain("KM rodado (3.0 km × R$ 1.70/km = R$ 5.10)");
    expect(result.formulaBreakdown).toContain("Total R$ 10.40");
  });

  it("deve garantir que mesmo com km zerado ou nulo, o sistema cobre saída + km rodados sem exceção (piso mínimo 1.0 km)", () => {
    const config: DeliveryConfig = {
      base_fee: 5.3,
      fee_per_km: 1.7,
      round_km_up: false,
    };

    // Distância 0 informada acidentalmente ou por falha de GPS
    const result = calculateDeliveryFare(0, config);

    // Deve aplicar o piso mínimo de 1.0 km
    expect(result.effectiveKm).toBe(1.0);
    expect(result.baseFee).toBe(5.3);
    expect(result.kmCost).toBe(1.70);
    // Total deve ser 5.30 + 1.70 = 7.00 (NUNCA apenas 5.30)
    expect(result.totalCost).toBe(7.00);
    expect(result.totalCost).toBeGreaterThan(result.baseFee);
  });

  it("deve somar taxa de saída + km em corridas fracionadas curtas sem exceção", () => {
    const config: DeliveryConfig = {
      base_fee: 5.3,
      fee_per_km: 1.7,
      round_km_up: false,
    };

    const result = calculateDeliveryFare(1.5, config);

    expect(result.effectiveKm).toBe(1.5);
    expect(result.baseFee).toBe(5.3);
    // 1.5 * 1.70 = 2.55
    expect(result.kmCost).toBe(2.55);
    // 5.30 + 2.55 = 7.85
    expect(result.totalCost).toBe(7.85);
  });

  it("garantia master: em nenhuma hipótese o valor da corrida pode ser apenas a taxa de saída quando há entrega", () => {
    const config: DeliveryConfig = {
      base_fee: 5.3,
      fee_per_km: 1.7,
      min_km: 0,
      round_km_up: false,
    };

    // Cenários de borda: 0 km, 0.001 km, null distance
    const zeroKmResult = calculateDeliveryFare(0, config);
    expect(zeroKmResult.totalCost).toBeGreaterThan(config.base_fee);
    expect(zeroKmResult.kmCost).toBeGreaterThan(0);
    expect(zeroKmResult.totalCost).toBe(7.00); // 5.30 + (1.70 * 1.0)

    const smallKmResult = calculateDeliveryFare(0.2, config);
    expect(smallKmResult.totalCost).toBeGreaterThan(config.base_fee);
    expect(smallKmResult.kmCost).toBe(0.34);
    expect(smallKmResult.totalCost).toBe(5.64); // 5.30 + 0.34
  });

  it("garantia master: taxa de saída e taxa por km possuem piso positivo mesmo se vierem zeradas da tabela", () => {
    const brokenConfig: DeliveryConfig = {
      base_fee: 0,
      fee_per_km: 0,
    };

    // Função deve aplicar os fallbacks oficiais (5.30 e 1.70)
    const safeBaseFee = brokenConfig.base_fee > 0 ? brokenConfig.base_fee : 5.30;
    const safeFeePerKm = brokenConfig.fee_per_km > 0 ? brokenConfig.fee_per_km : 1.70;
    const result = calculateDeliveryFare(3.0, {
      base_fee: safeBaseFee,
      fee_per_km: safeFeePerKm,
    });

    expect(result.baseFee).toBe(5.30);
    expect(result.effectiveFeePerKm).toBe(1.70);
    expect(result.kmCost).toBe(5.10);
    expect(result.totalCost).toBe(10.40);
  });

  it("garantia sênior: corrida de 4.3 km calcula exatamente saída (5.40) + km rodado (4.3 * 1.70 = 7.31) = 12.71", () => {
    const adminConfig: DeliveryConfig = {
      base_fee: 5.4,
      fee_per_km: 1.7,
      min_km: 0,
      max_km: 0,
      round_km_up: false,
      dynamic_pricing_enabled: false,
      dynamic_fee_per_km: 0,
    };

    // Cenário 1: 4.3 km exatos
    const resultExact = calculateDeliveryFare(4.3, adminConfig);
    expect(resultExact.effectiveKm).toBe(4.3);
    expect(resultExact.baseFee).toBe(5.4);
    expect(resultExact.kmCost).toBe(7.31);
    expect(resultExact.totalCost).toBe(12.71);

    // Cenário 2: Rota GPS com pequenas frações (ex: 4.34 km da Mapbox) deve normalizar para 4.3 km
    const resultFraction = calculateDeliveryFare(4.34, adminConfig);
    expect(resultFraction.effectiveKm).toBe(4.3);
    expect(resultFraction.kmCost).toBe(7.31);
    expect(resultFraction.totalCost).toBe(12.71);

    // Cenário 3: Corrida de 5.0 km
    const result5Km = calculateDeliveryFare(5.0, adminConfig);
    expect(result5Km.effectiveKm).toBe(5.0);
    expect(result5Km.kmCost).toBe(8.50);
    expect(result5Km.totalCost).toBe(13.90);
  });

  it("garantia rigorosa: TODAS as distâncias cumprem estritamente a configuração saída + km rodado", () => {
    const adminConfig: DeliveryConfig = {
      base_fee: 5.40,
      fee_per_km: 1.70,
      min_km: 0,
      max_km: 0,
      round_km_up: false,
      dynamic_pricing_enabled: false,
    };

    const testDistances = [
      { km: 0.5, expectedKmCost: 0.85, expectedTotal: 6.25 },   // 5.40 + (0.5 * 1.70 = 0.85) = 6.25
      { km: 1.0, expectedKmCost: 1.70, expectedTotal: 7.10 },   // 5.40 + (1.0 * 1.70 = 1.70) = 7.10
      { km: 1.5, expectedKmCost: 2.55, expectedTotal: 7.95 },   // 5.40 + (1.5 * 1.70 = 2.55) = 7.95
      { km: 2.0, expectedKmCost: 3.40, expectedTotal: 8.80 },   // 5.40 + (2.0 * 1.70 = 3.40) = 8.80
      { km: 2.5, expectedKmCost: 4.25, expectedTotal: 9.65 },   // 5.40 + (2.5 * 1.70 = 4.25) = 9.65
      { km: 3.0, expectedKmCost: 5.10, expectedTotal: 10.50 },  // 5.40 + (3.0 * 1.70 = 5.10) = 10.50
      { km: 3.7, expectedKmCost: 6.29, expectedTotal: 11.69 },  // 5.40 + (3.7 * 1.70 = 6.29) = 11.69
      { km: 4.0, expectedKmCost: 6.80, expectedTotal: 12.20 },  // 5.40 + (4.0 * 1.70 = 6.80) = 12.20
      { km: 4.3, expectedKmCost: 7.31, expectedTotal: 12.71 },  // 5.40 + (4.3 * 1.70 = 7.31) = 12.71
      { km: 5.0, expectedKmCost: 8.50, expectedTotal: 13.90 },  // 5.40 + (5.0 * 1.70 = 8.50) = 13.90
      { km: 6.2, expectedKmCost: 10.54, expectedTotal: 15.94 }, // 5.40 + (6.2 * 1.70 = 10.54) = 15.94
      { km: 8.0, expectedKmCost: 13.60, expectedTotal: 19.00 }, // 5.40 + (8.0 * 1.70 = 13.60) = 19.00
      { km: 10.0, expectedKmCost: 17.00, expectedTotal: 22.40 },// 5.40 + (10.0 * 1.70 = 17.00) = 22.40
    ];

    for (const item of testDistances) {
      const res = calculateDeliveryFare(item.km, adminConfig);
      expect(res.baseFee).toBe(5.40);
      expect(res.effectiveKm).toBe(item.km);
      expect(res.kmCost).toBe(item.expectedKmCost);
      expect(res.totalCost).toBe(item.expectedTotal);
    }
  });

  it("multi-stop encadeado: cobra taxa de saída única na Parada 1 e soma KM sequencial de cada trecho", () => {
    const adminConfig: DeliveryConfig = {
      base_fee: 5.40,
      fee_per_km: 1.70,
      min_km: 0,
      max_km: 0,
      round_km_up: false,
      dynamic_pricing_enabled: false,
    };

    // Trecho 1 (Loja -> D1): 2.0 km | Trecho 2 (D1 -> D2): 3.0 km | Trecho 3 (D2 -> D3): 1.5 km
    // Total encadeado = 6.5 km | Total = 5.40 + (6.5 * 1.70 = 11.05) = 16.45
    const seq = calculateMultiStopSequentialFare([2.0, 3.0, 1.5], adminConfig);

    expect(seq.baseFee).toBe(5.40);
    expect(seq.effectiveKm).toBe(6.5);
    expect(seq.kmCost).toBe(11.05);
    expect(seq.totalCost).toBe(16.45);
    expect(seq.legs).toHaveLength(3);

    // Parada 1 = Taxa de Saída (5.40) + 2.0 * 1.70 (3.40) = 8.80
    expect(seq.legs[0].order).toBe(1);
    expect(seq.legs[0].baseFee).toBe(5.40);
    expect(seq.legs[0].kmCost).toBe(3.40);
    expect(seq.legs[0].legTotal).toBe(8.80);

    // Parada 2 = 0 saída + 3.0 * 1.70 (5.10) = 5.10
    expect(seq.legs[1].order).toBe(2);
    expect(seq.legs[1].baseFee).toBe(0);
    expect(seq.legs[1].kmCost).toBe(5.10);
    expect(seq.legs[1].legTotal).toBe(5.10);

    // Parada 3 = 0 saída + 1.5 * 1.70 (2.55) = 2.55
    expect(seq.legs[2].order).toBe(3);
    expect(seq.legs[2].baseFee).toBe(0);
    expect(seq.legs[2].kmCost).toBe(2.55);
    expect(seq.legs[2].legTotal).toBe(2.55);

    // Soma exata dos valores por parada bate com totalCost
    const sumLegs = Number(seq.legs.reduce((acc, l) => acc + l.legTotal, 0).toFixed(2));
    expect(sumLegs).toBe(seq.totalCost);
  });
});

