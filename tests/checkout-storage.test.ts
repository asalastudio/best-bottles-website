// @vitest-environment jsdom
import { expect, it } from "vitest";
import { restoreCart, applyReceipt, persist, storageKey } from "../src/lib/checkout/cartStorage";
it("migrates once and preserves later additions and unrelated lines", () => {
    localStorage.clear();
    const before = JSON.stringify([
        { graceSku: "A", quantity: 10, shopifyVariantId: "1" },
        { graceSku: "B", quantity: 2 },
    ]);
    localStorage.setItem("bb-grace-cart", before);
    const c = restoreCart(localStorage);
    const lines = [{ id: c.items[0].lineId!, variantId: "1", quantity: 10 }];
    c.pending.push({ attempt: "t", lines });
    persist(localStorage, c);
    expect(localStorage.getItem("bb-grace-cart")).toBe(before);
    const saved = restoreCart(localStorage);
    saved.items[0].quantity += 3;
    expect(applyReceipt(saved, "t", [])).toBe(saved);
    const final = applyReceipt(saved, "t", lines);
    expect(final.items.map((i) => i.quantity)).toEqual([3, 2]);
    expect(applyReceipt(final, "t", lines)).toBe(final);
    persist(localStorage, final, saved.revision);
    expect(() => persist(localStorage, saved)).toThrow();
});
it("preserves malformed input", () => {
    localStorage.clear();
    localStorage.setItem("bb-grace-cart", "bad");
    expect(() => restoreCart(localStorage)).toThrow();
    expect(localStorage.getItem(storageKey)).toBeNull();
});
it("keeps guest and wholesale carts isolated", () => {
    localStorage.clear();
    localStorage.setItem("bb-grace-cart", JSON.stringify([{ graceSku: "A", quantity: 10 }]));
    expect(restoreCart(localStorage, "account1").items).toHaveLength(0);
    const account = restoreCart(localStorage, "account1");
    account.items.push({ graceSku: "B", lineId: "b", itemName: "B", quantity: 5, unitPrice: 1 });
    persist(localStorage, account);
    expect(restoreCart(localStorage, "account2").items).toHaveLength(0);
    expect(restoreCart(localStorage, "account1").items[0].graceSku).toBe("B");
    expect(restoreCart(localStorage).items[0].graceSku).toBe("A");
});
