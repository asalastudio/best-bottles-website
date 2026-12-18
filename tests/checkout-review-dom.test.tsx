// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { CartProvider, useCart } from "@/components/CartProvider";

vi.mock("@/lib/analytics", () => ({ analytics: { checkoutStarted: vi.fn(), checkoutRedirected: vi.fn() } }));
function Harness() {
    const { checkout } = useCart();
    return (
        <button id="start" onClick={checkout}>
            Start
        </button>
    );
}
it("requires acceptance for revised prices and preserves excluded lines after a redirect", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const original = [
        { graceSku: "A", itemName: "Bottle", quantity: 10, unitPrice: 4, shopifyVariantId: "11" },
        { graceSku: "B", itemName: "Pump", quantity: 4, unitPrice: 2, shopifyVariantId: "22" },
    ];
    localStorage.setItem("bb-grace-cart", JSON.stringify(original));
    const send = vi
        .fn()
        .mockResolvedValueOnce({
            ok: true,
            json: async () => ({
                review: [
                    { variantId: "11", quantity: 10, cents: 500, reason: "" },
                    { variantId: "22", quantity: 4, cents: 0, reason: "Unavailable", suggestions: [] },
                ],
                token: "signed",
                attempt: "attempt1",
            }),
        })
        .mockResolvedValueOnce({
            ok: true,
            json: async () => ({ attempt: "attempt1", checkoutUrl: location.href + "#checkout" }),
        });
    vi.stubGlobal("fetch", send);
    try {
        await act(async () =>
            root.render(
                <CartProvider>
                    <Harness />
                </CartProvider>,
            ),
        );
        const dialog = host.querySelector("dialog")!;
        dialog.showModal = () => dialog.setAttribute("open", "");
        dialog.close = () => dialog.removeAttribute("open");
        await act(async () => host.querySelector<HTMLButtonElement>("#start")!.click());
        const confirm = dialog.querySelector<HTMLButtonElement>('button[type="submit"]')!;
        expect(confirm.disabled).toBe(true);
        expect(dialog.textContent).toContain("Previously $4.00");
        const choices = dialog.querySelectorAll<HTMLInputElement>("input");
        expect(choices[1].disabled).toBe(true);
        await act(async () => choices[0].click());
        expect(confirm.disabled).toBe(false);
        await act(async () => confirm.click());
        expect(JSON.parse(send.mock.calls[1][1].body).selected).toEqual(["11"]);
        await act(async () => window.dispatchEvent(new Event("pagehide")));
        const stored = JSON.parse(localStorage.getItem("bb-grace-cart-v2")!);
        expect(stored.items).toHaveLength(2);
        expect(stored.pending[0].lines).toHaveLength(1);
    } finally {
        await act(async () => root.unmount());
        host.remove();
        localStorage.clear();
        vi.unstubAllGlobals();
    }
});
