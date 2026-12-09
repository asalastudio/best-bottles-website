// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/useGrace", () => ({ useGrace: () => ({ openPanel: vi.fn() }) }));

import PdpBuyBox, { type PdpBuyBoxProps } from "@/components/pdp/PdpBuyBox";
import { tiersFor } from "@/lib/products/pdp-redesign/model";
import type { ProductVariant } from "@/app/products/[slug]/ProductDetailClient";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * GBCyl5RollBlkDot's published ladder, as bestbottles.com lists it. The 4,320
 * pack's rate rounds to $0.47, so only its published total ($2,021.76) prices
 * the pack exactly: the menu must read `totalPrice`, not minQty × unitPrice.
 */
const ladder = [
    { minQty: 1, unitPrice: 0.6, totalPrice: 0.6 },
    { minQty: 12, unitPrice: 0.57, totalPrice: 6.84 },
    { minQty: 144, unitPrice: 0.54, totalPrice: 77.76 },
    { minQty: 864, unitPrice: 0.51, totalPrice: 440.64 },
    { minQty: 4320, unitPrice: 0.47, totalPrice: 2021.76 },
];
const tiers = tiersFor({ webPrice1pc: 0.6, priceTiers: ladder } as unknown as ProductVariant);
const honoredTiers = tiers.map((tier) => ({ ...tier, appliesAtCheckout: true }));
const formatPrice = (usd: number) => `$${usd.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

let host: HTMLDivElement | null = null;
let root: Root | null = null;
afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
    host = null;
    root = null;
});

/** The page's side of the contract: it keeps the total piece count and prices it at the active break. */
function Harness({ onQty, honored = false }: { onQty: PdpBuyBoxProps["onQty"]; honored?: boolean }) {
    const [qty, setQty] = useState(1);
    const activeTiers = honored ? honoredTiers : tiers;
    const rate = honored
        ? ([...activeTiers].reverse().find((tier) => qty >= tier.minQty)?.unitPrice ?? 0.6)
        : 0.6;
    return createElement(PdpBuyBox, {
        swatchStyle: {}, selectionName: "Clear glass · Black Dot cap",
        rollers: [], activeRoller: null, rollerImages: {}, onRoller: vi.fn(),
        tiers: activeTiers, qty,
        onQty: (next, source) => { onQty(next, source); setQty(next); },
        unitPrice: rate, lineTotal: Math.round(rate * qty * 100) / 100,
        addState: "add", onAdd: vi.fn(), addedQty: null, formatPrice,
    });
}

function render(honored = false) {
    const onQty = vi.fn();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    act(() => root!.render(createElement(Harness, { onQty, honored })));
    return onQty;
}

const $ = (id: string) => host!.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
const click = (element: Element) => act(() => { (element as HTMLElement).click(); });
const qtyInput = () => $("pdp-qty") as HTMLInputElement;
const options = () => [...host!.querySelectorAll<HTMLButtonElement>("[data-testid='pdp-pack-menu'] [role='option']")];
const plus = () => host!.querySelector<HTMLButtonElement>("button[aria-label='Increase quantity']")!;

describe("product-page Set of × quantity (legacy format, 20 Nov 2026)", () => {
    it("bills the 1-pc online rate matching Cart & Shopify when volume tiers are not honored at checkout", () => {
        const onQty = render(false);
        click($("pdp-pack-toggle"));
        expect(options().map((option) => option.firstElementChild?.textContent)).toEqual([
            "Set of 1 – $0.60 each",
            "Set of 12 – $7.20 ($0.60 each)",
            "Set of 144 – $86.40 ($0.60 each)",
            "Set of 864 – $518.40 ($0.60 each)",
            "Set of 4,320 – $2,592.00 ($0.60 each)",
        ]);
        expect(options()[2].textContent).toContain("$0.54/ea on quote");
        click(options()[2]);
        expect(onQty).toHaveBeenLastCalledWith(144, "tier");
        expect($("pdp-pack-toggle").textContent).toContain("Set of 144 · $0.60 each");
        expect($("pdp-add").textContent).toBe("Add to cart · $86.40");
    });

    it("lists each pack from published pack totals when checkout honors volume tiers", () => {
        render(true);
        expect($("pdp-pack-toggle").textContent).toContain("Set of 1 · $0.60 each");
        expect($("pdp-total-qty").textContent).toBe("Total quantity: 1 pc");
        click($("pdp-pack-toggle"));
        expect(options().map((option) => option.firstElementChild?.textContent)).toEqual([
            "Set of 1 – $0.60 each",
            "Set of 12 – $6.84 ($0.57 each)",
            "Set of 144 – $77.76 ($0.54 each)",
            "Set of 864 – $440.64 ($0.51 each)",
            "Set of 4,320 – $2,021.76 ($0.47 each)",
        ]);
    });

    it("picking 144 starts at one pack: 144 pieces to the page, qty 1, priced at the pack when honored", () => {
        const onQty = render(true);
        click($("pdp-pack-toggle"));
        click(options()[2]);
        expect(onQty).toHaveBeenLastCalledWith(144, "tier");
        expect(qtyInput().value).toBe("1");
        expect($("pdp-pack-toggle").textContent).toContain("Set of 144 · $0.54 each");
        expect($("pdp-total-qty").textContent).toBe("Total quantity: 144 pcs");
        expect($("pdp-add").textContent).toBe("Add to cart · $77.76");

        // + adds a whole pack, not a piece.
        click(plus());
        expect(onQty).toHaveBeenLastCalledWith(288, "stepper");
        expect(qtyInput().value).toBe("2");
        expect($("pdp-total-qty").textContent).toBe("Total quantity: 288 pcs");
        expect($("pdp-add").textContent).toBe("Add to cart · $155.52");
    });

    it("prices the 4,320 pack at its published total when honored, not 4,320 × the rounded rate", () => {
        render(true);
        click($("pdp-pack-toggle"));
        click(options()[4]);
        expect($("pdp-add").textContent).toBe("Add to cart · $2,021.76");
    });

    it("shows no case link and no rate note under Add to Cart (Best Bottles, 2026-12-01)", () => {
        render(false);
        expect(host!.querySelector('[data-testid="pdp-add-case"]')).toBeNull();
        expect(host!.textContent).not.toMatch(/Add a case|per case|rate billed online|confirmed on a quote/i);
    });
});
