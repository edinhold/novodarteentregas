import { describe, it, expect } from "vitest";
import { calculateMultiDeliveryPrice, MAX_MULTI_DELIVERY_STOPS } from "@/utils/multiDeliveryPricing";
import { calculateDeliveryFare } from "@/utils/deliveryPricing";

describe("calculateMultiDeliveryPrice (módulo exclusivo de múltiplas entregas)", () => {
  it("aplica taxa de saída única e soma trechos encadeados quando valor_parada_extra é 0 ou vazio", () => {
    const res = calculateMultiDeliveryPrice({
      legsDistanceKm: [2.4, 1.8, 3.1], // total 7.3 km
      config: {
        base_fee: 5.30,
        fee_per_km: 1.70,
        multi_stop_extra_fee: 0,
      },
    });

    expect(res.baseFee).toBe(5.30);
    expect(res.effectiveKm).toBe(7.3);
    expect(res.kmCost).toBe(12.41); // 7.3 * 1.70 = 12.41
    expect(res.extraStopsCount).toBe(2);
    expect(res.extraStopsCost).toBe(0);
    expect(res.totalCost).toBe(17.71); // 5.30 + 12.41
    expect(res.legs).toHaveLength(3);
    expect(res.legs[0].label).toBe("Loja → Destino 1");
    expect(res.legs[1].label).toBe("Destino 1 → 2");
    expect(res.legs[2].label).toBe("Destino 2 → 3");
  });

  it("aplica valor_parada_extra para (qtd_paradas - 1) quando configurado > 0", () => {
    const res = calculateMultiDeliveryPrice({
      legsDistanceKm: [3.0, 2.0, 1.5, 2.5], // 4 paradas, 9.0 km
      config: {
        base_fee: 5.50,
        fee_per_km: 2.00,
        multi_stop_extra_fee: 1.50,
      },
    });

    expect(res.stopsCount).toBe(4);
    expect(res.extraStopsCount).toBe(3);
    expect(res.extraStopFee).toBe(1.50);
    expect(res.extraStopsCost).toBe(4.50); // 3 * 1.50
    expect(res.kmCost).toBe(18.00); // 9.0 * 2.00
    expect(res.totalCost).toBe(28.00); // 5.50 + 18.00 + 4.50
  });

  it("limita até 10 paradas por rota múltipla", () => {
    const twelveLegs = Array.from({ length: 12 }, () => 1.0);
    const res = calculateMultiDeliveryPrice({
      legsDistanceKm: twelveLegs,
      config: {
        base_fee: 5.00,
        fee_per_km: 2.00,
        multi_stop_extra_fee: 1.00,
      },
    });

    expect(MAX_MULTI_DELIVERY_STOPS).toBe(10);
    expect(res.stopsCount).toBe(10);
    expect(res.extraStopsCount).toBe(9);
    expect(res.effectiveKm).toBe(10.0);
    expect(res.totalCost).toBe(34.00); // 5.00 + 20.00 + 9.00
  });

  it("mantém a corrida simples (calculateDeliveryFare) completamente inalterada", () => {
    const single = calculateDeliveryFare(7.3, {
      base_fee: 5.30,
      fee_per_km: 1.70,
    });
    expect(single.totalCost).toBe(17.71);
  });
});
