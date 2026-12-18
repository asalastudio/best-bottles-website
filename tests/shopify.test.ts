/**
 * Shopify Utilities — Unit Tests
 *
 * Tests checkout URL building, domain parsing, and edge cases
 * that directly affect the purchase flow.
 */

import { describe, expect, it, vi, beforeEach, afterAll } from "vitest";
import {
    buildCheckoutUrl,
    createStorefrontCartCheckout,
    getShopifyDomain,
    getStorefrontAccessToken,
    normalizeShopifyVariantId,
    resolveAnonymousCheckoutUrl,
    resolveCheckoutVariantsByIds,
    variantMerchandiseId,
    type CheckoutLineItem,
} from "../src/lib/shopify";

// ─── getShopifyDomain ───────────────────────────────────────────────────────

describe("getShopifyDomain", () => {
    const originalEnv = process.env;

    beforeEach(() => {
        process.env = { ...originalEnv };
    });

    it("returns raw domain when no protocol", () => {
        process.env.NEXT_PUBLIC_SHOPIFY_STORE_DOMAIN = "best-bottles.myshopify.com";
        expect(getShopifyDomain()).toBe("best-bottles.myshopify.com");
    });

    it("strips https:// prefix", () => {
        process.env.NEXT_PUBLIC_SHOPIFY_STORE_DOMAIN = "https://best-bottles.myshopify.com";
        expect(getShopifyDomain()).toBe("best-bottles.myshopify.com");
    });

    it("strips http:// prefix", () => {
        process.env.NEXT_PUBLIC_SHOPIFY_STORE_DOMAIN = "http://best-bottles.myshopify.com";
        expect(getShopifyDomain()).toBe("best-bottles.myshopify.com");
    });

    it("strips trailing slash", () => {
        process.env.NEXT_PUBLIC_SHOPIFY_STORE_DOMAIN = "best-bottles.myshopify.com/";
        expect(getShopifyDomain()).toBe("best-bottles.myshopify.com");
    });

    it("strips both protocol and trailing slash", () => {
        process.env.NEXT_PUBLIC_SHOPIFY_STORE_DOMAIN = "https://best-bottles.myshopify.com/";
        expect(getShopifyDomain()).toBe("best-bottles.myshopify.com");
    });

    it("returns empty string when env var is not set", () => {
        delete process.env.NEXT_PUBLIC_SHOPIFY_STORE_DOMAIN;
        expect(getShopifyDomain()).toBe("");
    });

    afterAll(() => {
        process.env = originalEnv;
    });
});

// ─── buildCheckoutUrl ───────────────────────────────────────────────────────

describe("buildCheckoutUrl", () => {
    beforeEach(() => {
        process.env.NEXT_PUBLIC_SHOPIFY_STORE_DOMAIN = "best-bottles.myshopify.com";
    });

    it("builds URL for a single item", () => {
        const items: CheckoutLineItem[] = [{ variantId: "12345", quantity: 1 }];
        const url = buildCheckoutUrl(items);
        expect(url).toBe("https://best-bottles.myshopify.com/cart/12345:1");
    });

    it("builds URL for multiple items", () => {
        const items: CheckoutLineItem[] = [
            { variantId: "11111", quantity: 2 },
            { variantId: "22222", quantity: 5 },
            { variantId: "33333", quantity: 144 },
        ];
        const url = buildCheckoutUrl(items);
        expect(url).toBe("https://best-bottles.myshopify.com/cart/11111:2,22222:5,33333:144");
    });

    it("handles empty items array", () => {
        const url = buildCheckoutUrl([]);
        expect(url).toBe("https://best-bottles.myshopify.com/cart/");
    });

    it("handles large B2B quantities", () => {
        const items: CheckoutLineItem[] = [{ variantId: "99999", quantity: 5000 }];
        const url = buildCheckoutUrl(items);
        expect(url).toBe("https://best-bottles.myshopify.com/cart/99999:5000");
    });

    it("preserves variant ID as string (not parsed as number)", () => {
        // Shopify variant IDs can be very large — must stay as string
        const items: CheckoutLineItem[] = [{ variantId: "49876543210987", quantity: 1 }];
        const url = buildCheckoutUrl(items);
        expect(url).toContain("49876543210987:1");
    });
});

// ─── normalizeShopifyVariantId ───────────────────────────────────────────────

describe("normalizeShopifyVariantId", () => {
    it("converts Shopify variant GIDs to numeric cart IDs", () => {
        expect(normalizeShopifyVariantId("gid://shopify/ProductVariant/49876543210987")).toBe("49876543210987");
    });

    it("preserves numeric IDs and rejects empty values", () => {
        expect(normalizeShopifyVariantId(" 12345 ")).toBe("12345");
        expect(normalizeShopifyVariantId("")).toBeNull();
        expect(normalizeShopifyVariantId(null)).toBeNull();
        expect(normalizeShopifyVariantId(undefined)).toBeNull();
    });
});

// ─── Server-side checkout validation ───────────────────────────────────────

describe("resolveCheckoutVariantsByIds", () => {
    const originalFetch = global.fetch;
    const originalEnv = process.env;

    beforeEach(() => {
        process.env = {
            ...originalEnv,
            NEXT_PUBLIC_SHOPIFY_STORE_DOMAIN: "best-bottles.myshopify.com",
            SHOPIFY_ADMIN_TOKEN: "test-token",
        };
    });

    afterAll(() => {
        global.fetch = originalFetch;
        process.env = originalEnv;
    });

    it("rejects direct variant IDs whose parent product is draft or unpublished", async () => {
        global.fetch = vi.fn().mockResolvedValue(
            new Response(JSON.stringify({
                data: {
                    nodes: [
                        {
                            id: "gid://shopify/ProductVariant/111",
                            sku: "READY",
                            availableForSale: true,
                            product: {
                                status: "ACTIVE",
                                publishedAt: "2026-07-29T00:00:00Z",
                            },
                        },
                        {
                            id: "gid://shopify/ProductVariant/222",
                            sku: "DRAFT",
                            availableForSale: true,
                            product: {
                                status: "DRAFT",
                                publishedAt: null,
                            },
                        },
                        {
                            id: "gid://shopify/ProductVariant/333",
                            sku: "UNPUBLISHED",
                            availableForSale: true,
                            product: {
                                status: "ACTIVE",
                                publishedAt: null,
                            },
                        },
                    ],
                },
            }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            }),
        ) as typeof fetch;

        const result = await resolveCheckoutVariantsByIds(["111", "222", "333"]);

        expect(result).toEqual([
            { variantId: "111", sku: "READY", available: true },
            { variantId: "222", sku: "DRAFT", available: false },
            { variantId: "333", sku: "UNPUBLISHED", available: false },
        ]);
    });
});

// ─── UX-critical: checkout flow scenarios ───────────────────────────────────

describe("UX: checkout flow scenarios", () => {
    beforeEach(() => {
        process.env.NEXT_PUBLIC_SHOPIFY_STORE_DOMAIN = "best-bottles.myshopify.com";
    });

    it("typical B2B order: 3 products at volume quantities", () => {
        const items: CheckoutLineItem[] = [
            { variantId: "40001", quantity: 144 },  // 1 gross of bottles
            { variantId: "40002", quantity: 144 },  // matching closures
            { variantId: "40003", quantity: 10 },   // sample components
        ];
        const url = buildCheckoutUrl(items);
        expect(url).toMatch(/^https:\/\/best-bottles\.myshopify\.com\/cart\//);
        expect(url).toContain("40001:144");
        expect(url).toContain("40002:144");
        expect(url).toContain("40003:10");
    });

    it("single sample order", () => {
        const items: CheckoutLineItem[] = [{ variantId: "50001", quantity: 1 }];
        const url = buildCheckoutUrl(items);
        expect(url).toMatch(/\/cart\/50001:1$/);
    });
});

describe("variantMerchandiseId", () => {
    it("turns numeric IDs and GIDs into Storefront merchandise IDs", () => {
        expect(variantMerchandiseId("49876543210987")).toBe(
            "gid://shopify/ProductVariant/49876543210987",
        );
        expect(variantMerchandiseId("gid://shopify/ProductVariant/49876543210987")).toBe(
            "gid://shopify/ProductVariant/49876543210987",
        );
    });
});

describe("createStorefrontCartCheckout", () => {
    const originalFetch = global.fetch;
    const originalEnv = process.env;

    beforeEach(() => {
        process.env = {
            ...originalEnv,
            NEXT_PUBLIC_SHOPIFY_STORE_DOMAIN: "best-bottles.myshopify.com",
            SHOPIFY_STOREFRONT_TOKEN: "storefront-token",
        };
    });

    afterAll(() => {
        global.fetch = originalFetch;
        process.env = originalEnv;
    });

    it("returns null without calling Shopify when the Storefront token is missing", async () => {
        delete process.env.SHOPIFY_STOREFRONT_TOKEN;
        global.fetch = vi.fn() as typeof fetch;

        expect(getStorefrontAccessToken()).toBeNull();
        await expect(createStorefrontCartCheckout([
            { variantId: "12345", quantity: 2, sku: "GB-CYL-CLR-9ML" },
        ])).resolves.toBeNull();
        expect(global.fetch).not.toHaveBeenCalled();
    });

    it("creates a Storefront Cart with merchandise GIDs and SKU attributes", async () => {
        global.fetch = vi.fn().mockResolvedValue(
            new Response(JSON.stringify({
                data: {
                    cartCreate: {
                        cart: {
                            id: "gid://shopify/Cart/abc",
                            lines:{nodes:[{quantity:12, merchandise:{id:"gid://shopify/ProductVariant/12345"},cost:{totalAmount:{currencyCode:"USD",amount:"12"}}}]},
                            checkoutUrl: "https://best-bottles.myshopify.com/cart/c/abc",
                        },
                        userErrors: [],
                    },
                },
            }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            }),
        ) as typeof fetch;

        const result = await createStorefrontCartCheckout([
            { variantId: "12345",unitPrice:1, quantity: 12, sku: "GB-CYL-CLR-9ML" },
        ]);

        expect(result).toEqual({
            cartId: "gid://shopify/Cart/abc",
            checkoutUrl: "https://best-bottles.myshopify.com/cart/c/abc",
        });

        const [, init] = (global.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [
            string,
            { headers: Record<string, string>; body: string },
        ];
        expect(init.headers["X-Shopify-Storefront-Access-Token"]).toBe("storefront-token");
        const body = JSON.parse(init.body) as {
            variables: {
                input: {
                    lines: Array<{
                        merchandiseId: string;
                        quantity: number;
                        attributes?: Array<{ key: string; value: string }>;
                    }>;
                    attributes: Array<{ key: string; value: string }>;
                };
            };
        };
        expect(body.variables.input.lines).toEqual([{
            merchandiseId: "gid://shopify/ProductVariant/12345",
            quantity: 12,
            attributes: [{ key: "sku", value: "GB-CYL-CLR-9ML" }],
        }]);
        expect(body.variables.input.attributes).toEqual([
            { key: "channel", value: "headless" },
            { key: "source", value: "bestbottles.com" },
        ]);
    });

    it("returns null when Shopify reports cartCreate userErrors", async () => {
        global.fetch = vi.fn().mockResolvedValue(
            new Response(JSON.stringify({
                data: {
                    cartCreate: {
                        cart: null,
                        userErrors: [{ message: "Merchandise does not exist" }],
                    },
                },
            }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            }),
        ) as typeof fetch;

        await expect(createStorefrontCartCheckout([
            { variantId: "999", quantity: 1 },
        ])).resolves.toBeNull();
    });
});

describe("resolveAnonymousCheckoutUrl", () => {
    const originalFetch = global.fetch;
    const originalEnv = process.env;

    beforeEach(() => {
        process.env = {
            ...originalEnv,
            NEXT_PUBLIC_SHOPIFY_STORE_DOMAIN: "best-bottles.myshopify.com",
        };
    });

    afterAll(() => {
        global.fetch = originalFetch;
        process.env = originalEnv;
    });

    it("uses the Storefront checkout URL when cartCreate succeeds", async () => {
        process.env.SHOPIFY_STOREFRONT_TOKEN = "storefront-token";
        global.fetch = vi.fn().mockResolvedValue(
            new Response(JSON.stringify({
                data: {
                    cartCreate: {
                        cart: {
                            id: "gid://shopify/Cart/xyz",
                            lines:{nodes:[{quantity:1, merchandise:{id:"gid://shopify/ProductVariant/12345"},cost:{totalAmount:{currencyCode:"USD",amount:"1"}}}]},
                            checkoutUrl: "https://best-bottles.myshopify.com/checkouts/cn/xyz",
                        },
                        userErrors: [],
                    },
                },
            }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            }),
        ) as typeof fetch;

        await expect(resolveAnonymousCheckoutUrl([
            { variantId: "12345", quantity: 1,unitPrice:1 },
        ])).resolves.toEqual({
            checkoutUrl: "https://best-bottles.myshopify.com/checkouts/cn/xyz",
            checkoutMode: "storefront",
            cartId: "gid://shopify/Cart/xyz",
        });
    });

    it("blocks the unchecked permalink when the Storefront token is missing", async () => {
        delete process.env.SHOPIFY_STOREFRONT_TOKEN;
        global.fetch = vi.fn() as typeof fetch;

        await expect(resolveAnonymousCheckoutUrl([
            { variantId: "12345", quantity: 3 },
        ])).rejects.toThrow("verify");
        expect(global.fetch).not.toHaveBeenCalled();
    });
});
