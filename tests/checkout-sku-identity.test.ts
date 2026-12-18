import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "../src/app/api/shopify/resolve-variants/route";
import { reviewLines } from "../src/lib/checkout/review";
const m = vi.hoisted(() => ({
    shop: vi.fn(),
    catalog: vi.fn(),
    cart: vi.fn(),
    draft: vi.fn(),
    viewer: vi.fn(),
    mutation: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/graceRateLimitServer", () => ({ enforceGraceRateLimit: async () => null }));
vi.mock("@/lib/portal/server", () => ({ getPortalViewer: m.viewer }));
vi.mock("@/lib/portal/convexClient", () => ({
    getPortalConvex: () => ({ query: m.catalog, mutation: m.mutation }),
    getPortalConvexWriteToken: () => "test",
}));
vi.mock("@/lib/shopify", () => ({
    resolveCheckoutVariantsByIds: m.shop,
    createStorefrontCartCheckout: m.cart,
    getShopifyDomain: () => "test.myshopify.com",
}));
vi.mock("@/lib/portal/wholesaleCheckout", () => ({ resolveWholesaleCheckoutUrl: m.draft }));
const line = { sku: "A", quantity: 2, shopifyVariantId: "123" };
const state = { variantId: "123", sku: "A", available: true, maxOrderableQuantity: 5, price: "25" };
const product = { graceSku: "A", websiteSku: "AA", webPrice1pc: 25, shopifySellable: true };
const body = { items: [line], revision: "abc" };
function post(data: unknown) {
    return POST(
        new NextRequest("https://app.test/api/shopify/resolve-variants", {
            method: "POST",
            headers: { cookie: "bb-checkout-session=guest" },
            body: JSON.stringify(data),
        }),
    );
}
async function commit(b = body) {
    const review = await (await post(b)).json();
    return post({ ...b, token: review.token, expires: review.expires, selected: ["123"] });
}
beforeEach(() => {
    vi.resetAllMocks();
    m.viewer.mockResolvedValue({});
    m.catalog.mockResolvedValue([product]);
    m.shop.mockResolvedValue([state]);
    m.cart.mockResolvedValue({
        cartId: "gid://shopify/Cart/test?key=s",
        checkoutUrl: "https://test.myshopify.com/checkout",
    });
    m.mutation.mockResolvedValue({ created: true });
});
describe("review before checkout", () => {
    it("passes $50 and binds the cart reference", async () => {
        expect((await commit()).status).toBe(200);
        expect(m.mutation.mock.calls[1][1].reference).toBe("test");
    });
    it("rejects a subtotal under $50 before handoff", async () => {
        expect((await commit({ ...body, items: [{ ...line, quantity: 1 }] })).status).toBe(422);
        expect(m.cart).not.toHaveBeenCalled();
    });
    it.each(["52799869845796", "54056451735844"])(
        "refuses fixture or retired ID %s even with matching SKU",
        async (id) => {
            m.shop.mockResolvedValue([{ ...state, variantId: id }]);
            expect((await reviewLines([{ ...line, shopifyVariantId: id }], false))[0].reason).toBeTruthy();
        },
    );
    it("does not re-resolve a cross-color identity", async () => {
        m.shop.mockResolvedValue([{ ...state, sku: "B" }]);
        expect((await commit()).status).toBe(422);
        expect(m.cart).not.toHaveBeenCalled();
    });
    it("requires current catalog membership", async () => {
        m.catalog.mockResolvedValue([null]);
        expect((await commit()).status).toBe(422);
    });
    it("never clamps or drops unavailable quantities", async () => {
        m.shop.mockResolvedValue([{ ...state, maxOrderableQuantity: 1 }]);
        expect((await commit()).status).toBe(422);
        expect(m.cart).not.toHaveBeenCalled();
    });
    it("rejects altered terms", async () => {
        m.shop.mockResolvedValueOnce([state]).mockResolvedValue([{ ...state, available: false }]);
        expect((await commit()).status).toBe(409);
    });
    it("prevents repeat creation while pending", async () => {
        m.mutation.mockResolvedValue({ created: false });
        expect((await commit()).status).toBe(202);
        expect(m.cart).not.toHaveBeenCalled();
    });
    it("keeps wholesale errors out of retail", async () => {
        m.viewer.mockResolvedValue({ clerkOrgId: "org", clerkUserId: "user" });
        m.draft.mockRejectedValue(Error("offline"));
        expect((await commit()).status).toBe(503);
        expect(m.draft).toHaveBeenCalled();
        expect(m.cart).not.toHaveBeenCalled();
    });
    it("rejects old clients without approval", async () => {
        expect((await post({ items: [line] })).status).toBe(422);
    });
});

it("only submits the explicitly selected available subset", async () => {
    const mixed = { revision: "subset", items: [line, { sku: "B", quantity: 10, shopifyVariantId: "222" }] };
    m.catalog.mockResolvedValue([product, null]);
    const { token, expires } = await (await post(mixed)).json();
    expect((await post({ ...mixed, token, expires, selected: ["123", "222"] })).status).toBe(422);
    expect(m.cart).not.toHaveBeenCalled();
    expect((await post({ ...mixed, token, expires, selected: ["123"] })).status).toBe(200);
    expect(m.cart.mock.calls[0][0]).toHaveLength(1);
});
it("requires linked parts and never accepts a forged review token", async () => {
    const linked = { ...body, items: [{ ...line, pairedSkus: ["PUMP"] }] };
    expect((await commit(linked)).status).toBe(422);
    expect((await post({ ...body, token: "fake", expires: Date.now() + 20000, selected: ["123"] })).status).toBe(409);
    expect(m.cart).not.toHaveBeenCalled();
});
it("blocks mismatched parent, nonpositive price and unknown stock", async () => {
    m.catalog.mockResolvedValue([{ ...product, parent: "gid://shopify/Product/99" }]);
    expect((await commit()).status).toBe(422);
    m.catalog.mockResolvedValue([product]);
    for (const data of [{ price: "0.00" }, { maxOrderableQuantity: undefined }, { available: false }]) {
        m.shop.mockResolvedValue([{ ...state, ...data }]);
        expect((await commit()).status).toBe(422);
    }
    expect(m.cart).not.toHaveBeenCalled();
});

it("permits an unchanged retail retry after Shopify refused to issue a URL", async () => {
    m.mutation.mockResolvedValueOnce({ created: true, claimId: "first" });
    m.cart.mockResolvedValueOnce(null);
    expect((await commit()).status).toBe(422);
    expect(m.mutation.mock.calls[1][1]).toMatchObject({ claimId: "first" });
    expect((await commit()).status).toBe(200);
});
