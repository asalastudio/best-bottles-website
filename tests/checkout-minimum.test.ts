import { describe, expect, it } from "vitest";
import { checkoutMinimum } from "../src/lib/checkout";
const line = (graceSku: string, unitPrice: number, quantity = 1) => ({ graceSku, shopifyVariantId: graceSku, unitPrice, quantity });
describe("cart-wide minimum", () => {
    it("combines builds and respects the exact cents boundary", () => {
        expect(checkoutMinimum([line("A", 20), line("B", 30)]).met).toBe(true);
        expect(checkoutMinimum([line("A", 18.6)])).toEqual({ subtotal: 18.6, remaining: 31.4, met: false });
        expect(checkoutMinimum([line("A", 49.99)]).met).toBe(false);
        expect(checkoutMinimum([line("A", .1, 500)]).met).toBe(true);
    });
    it("does not count quote-only, unavailable, or invalid lines", () => {
        expect(checkoutMinimum([{ ...line("A", 50), shopifySellable: false }, { ...line("B", 100), shopifyVariantId: null }, line("C", NaN), line("D", 100, -1)]).subtotal).toBe(0);
        expect(checkoutMinimum([{ ...line("SOLD", 50), stockStatus: "Out of Stock" }])).toEqual({
            subtotal: 0,
            remaining: 50,
            met: false,
        });
        expect(checkoutMinimum([{ ...line("QUOTE", 50), checkoutEligible: false }]).met).toBe(false);
    });
});
