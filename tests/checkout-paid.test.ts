import { it, expect, vi } from "vitest";
import { receivePaidOrder } from "../src/lib/checkout/orderReceipt";
import { replacements, blockedVariant } from "../convex/lib/checkoutPolicy";
const m = vi.hoisted(() => ({ mutation: vi.fn(), query: vi.fn(), admin: vi.fn() }));
vi.mock("@/lib/portal/convexClient", () => ({ getPortalConvex: () => m, getPortalConvexWriteToken: () => "test" }));
vi.mock("@/lib/shopify", () => ({ adminGraphQL: m.admin, getShopifyDomain: () => "qa.myshopify.com" }));
const paid = {
    id: 42,
    cart_token: "cart",
    financial_status: "paid",
    currency: "USD",
    line_items: [{ variant_id: 111, quantity: 3, price: "2.75" }],
};
it("requires paid non-test order evidence", async () => {
    for (const update of [{ test: true }, { cancelled_at: "now" }, { financial_status: "pending" }, { cart_token: "" }])
        await receivePaidOrder({ ...paid, ...update });
    expect(m.mutation).not.toHaveBeenCalled();
    await receivePaidOrder(paid);
    expect(m.mutation).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
            reference: "cart",
            order: "42",
            lines: [{ variantId: "111", quantity: 3, cents: 275 }],
        }),
    );
});
it("requires Shopify draft-to-order linkage before confirming a wholesale receipt", async () => {
    m.mutation.mockClear();
    const order = { ...paid, note_attributes: [{ name: "bb_attempt", value: "a".repeat(64) }] };
    m.query.mockResolvedValue("gid://shopify/DraftOrder/7");
    m.admin
        .mockResolvedValueOnce({ draftOrder: { order: { id: "gid://shopify/Order/100" } } })
        .mockResolvedValueOnce({ draftOrder: { order: { id: "gid://shopify/Order/42" } } });
    await receivePaidOrder(order);
    expect(m.mutation).not.toHaveBeenCalled();
    await receivePaidOrder(order);
    expect(m.mutation).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ reference: "gid://shopify/DraftOrder/7" }),
    );
});
it("blocks all retired IDs without blocking any current choice", () => {
    expect(replacements.size).toBe(98);
    expect([...replacements.values()].filter((x) => x.length === 2)).toHaveLength(30);
    for (const [id, choices] of replacements) {
        expect(blockedVariant(id)).toBe(true);
        expect(choices.some(blockedVariant)).toBe(false);
    }
});

it("accepts paid test receipts only from the local sandbox with a verified development plan", async () => {
    const domain = "qa.myshopify.com";
    const order = { ...paid, test: true };
    m.mutation.mockClear();
    m.admin.mockReset();
    try {
        vi.stubEnv("NODE_ENV", "development");
        vi.stubEnv("VERCEL", undefined);
        vi.stubEnv("SHOPIFY_PAYMENT_TEST_STORE", domain);
        vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://other.convex.cloud");
        await receivePaidOrder(order, domain);
        vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://helpful-elephant-638.convex.cloud");
        await receivePaidOrder(order, "other.myshopify.com");
        vi.stubEnv("NODE_ENV", "production");
        await receivePaidOrder(order, domain);
        expect(m.admin).not.toHaveBeenCalled();
        vi.stubEnv("NODE_ENV", "development");
        for (const partnerDevelopment of [false, true]) {
            m.admin.mockResolvedValueOnce({ shop: { myshopifyDomain: domain, plan: { partnerDevelopment } } });
            await receivePaidOrder(order, domain);
            expect(m.mutation).toHaveBeenCalledTimes(partnerDevelopment ? 1 : 0);
        }
    } finally {
        vi.unstubAllEnvs();
    }
});
