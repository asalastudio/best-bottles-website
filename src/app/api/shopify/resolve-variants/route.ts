import { checkoutMinimum, checkoutMinimumMessage } from "@/lib/checkout";
import { NextRequest } from "next/server";
import {
    normalizeShopifyVariantId,
    resolveAnonymousCheckoutUrl,
    resolveCheckoutVariantsByIds,
    resolveVariantsBySkus,
} from "@/lib/shopify";
import { enforceGraceRateLimit } from "@/lib/graceRateLimitServer";
import { resolveWholesaleCheckoutUrl } from "@/lib/portal/wholesaleCheckout";

/**
 * POST /api/shopify/resolve-variants
 *
 * Takes an array of { sku, websiteSku, shopifyVariantId, quantity } items and returns:
 * - resolved variant info for fallback SKU lines
 * - a ready-to-use Shopify checkout URL
 */
export async function POST(req: NextRequest) {
    const rateLimited = await enforceGraceRateLimit(req, {
        route: "shopify-resolve-variants",
        limit: 60,
        windowMs: 60_000,
    });
    if (rateLimited) return rateLimited;

    const body = (await req.json().catch(() => ({}))) as {
        items?: Array<{
            sku: string;
            websiteSku?: string | null;
            shopifyVariantId?: string | null;
            quantity: number;
        }>;
    };

    const requestedItems = (body.items ?? [])
        .map((item) => ({
            sku: String(item.sku ?? "").trim(),
            websiteSku: String(item.websiteSku ?? "").trim(),
            shopifyVariantId: normalizeShopifyVariantId(item.shopifyVariantId),
            quantity: Math.floor(Number(item.quantity)),
        }))
        .filter((item) => item.sku && Number.isFinite(item.quantity) && item.quantity > 0);

    if (!requestedItems.length) {
        return Response.json({ error: "No items provided" }, { status: 400 });
    }

    try {
        const directItems = requestedItems.filter((item) => item.shopifyVariantId);

        const token = process.env.SHOPIFY_ADMIN_TOKEN;
        if (!token) {
            return Response.json(
                { error: "Shopify Admin token not configured" },
                { status: 503 },
            );
        }

        // A variant ID in localStorage is not proof that Shopify can still sell
        // it. Re-check direct IDs server-side so draft/unpublished products do
        // not produce a cart permalink that Shopify answers with HTTP 410.
        const directVariantStates = directItems.length > 0
            ? await resolveCheckoutVariantsByIds(
                directItems.map((item) => item.shopifyVariantId as string),
            )
            : [];
        const directStateById = new Map(
            directVariantStates.map((state) => [state.variantId, state]),
        );
        // A saved ID can now belong to a different SKU after catalog repair.
        // Resolve stale or mismatched IDs again from the requested identity.
        const matchingDirectItems = directItems.filter((item) => {
            const state = directStateById.get(item.shopifyVariantId as string);
            return Boolean(state && (state.sku === item.sku
                || (item.websiteSku && state.sku === item.websiteSku)));
        });
        const fallbackItems = requestedItems.filter((item) => !matchingDirectItems.includes(item));
        const fallbackSkus = [...new Set(fallbackItems.map((item) => item.sku))];
        const clampedSkus: Array<{ sku: string; requested: number; available: number }> = [];
        const clampQty = (sku: string, requested: number, maxOrderable: number | null | undefined): number => {
            if (typeof maxOrderable === "number" && Number.isFinite(maxOrderable) && requested > maxOrderable) {
                const available = Math.max(0, Math.floor(maxOrderable));
                clampedSkus.push({ sku, requested, available });
                return available;
            }
            return requested;
        };

        const directCheckoutItems = matchingDirectItems.flatMap((item) => {
            const state = directStateById.get(item.shopifyVariantId as string);
            if (!state?.available) return [];
            const quantity = clampQty(item.sku, item.quantity, state.maxOrderableQuantity);
            if (quantity <= 0) return [];
            return [{
                variantId: state.variantId,
                quantity,
                sku: item.sku,
            }];
        });

        const variants = fallbackItems.length > 0
            ? await resolveVariantsBySkus(fallbackSkus)
            : [];
        const unavailableSkus = [
            ...matchingDirectItems
                .filter((item) => directStateById.get(item.shopifyVariantId as string)?.available === false)
                .map((item) => item.sku),
            ...variants.filter((v) => !v.available).map((v) => v.sku),
        ];

        const skuToQuantity = Object.fromEntries(
            requestedItems.map((i) => [i.sku, i.quantity]),
        );

        const resolvedCheckoutItems = variants
            .filter((v) => v.available)
            .flatMap((v) => {
                const quantity = clampQty(v.sku, skuToQuantity[v.sku] ?? 1, v.maxOrderableQuantity);
                if (quantity <= 0) return [];
                return [{
                    variantId: v.variantId,
                    quantity,
                    sku: v.sku,
                }];
            });
        const checkoutItems = [...directCheckoutItems, ...resolvedCheckoutItems];

        // Enforce against fresh Shopify prices AND clamped orderable stock so Shopify
        // cannot silently clamp a cart below the $50 order minimum after handoff.
        const prices = new Map([...directVariantStates, ...variants].map(v => [v.variantId, Number(v.price)]));
        const minimum = checkoutMinimum(checkoutItems.map(item => ({
            graceSku: item.variantId, shopifyVariantId: item.variantId,
            quantity: item.quantity, unitPrice: prices.get(item.variantId) ?? null,
        })));
        if (checkoutItems.length > 0 && !minimum.met) {
            const stockNote = clampedSkus.length > 0
                ? `Only ${clampedSkus.map((c) => `${c.available.toLocaleString("en-US")} of ${c.sku}`).join(", ")} currently in stock. `
                : "";
            return Response.json(
                {
                    error: `${stockNote}${checkoutMinimumMessage(minimum)}`,
                    code: "ORDER_MINIMUM",
                    ...(clampedSkus.length > 0 ? { clampedSkus } : {}),
                    ...minimum,
                },
                { status: 422 },
            );
        }

        // A signed-in wholesale account checks out through a draft order so the
        // Shopify CUSTOMER is attached and an approved resale certificate can
        // actually remove tax. Everyone else uses a Storefront Cart (Plus
        // headless checkout) and only falls back to a permalink if the Cart
        // API is unavailable.
        const wholesale =
            checkoutItems.length > 0 ? await resolveWholesaleCheckoutUrl(checkoutItems) : null;
        const storefront = !wholesale?.checkoutUrl && checkoutItems.length > 0
            ? await resolveAnonymousCheckoutUrl(checkoutItems)
            : null;

        const checkoutUrl = wholesale?.checkoutUrl ?? storefront?.checkoutUrl ?? null;
        const checkoutMode = wholesale?.checkoutUrl
            ? "wholesale"
            : (storefront?.checkoutMode ?? "anonymous");
        const unmatchedSkus = [
            ...fallbackSkus.filter((s) => !variants.some((v) => v.sku === s)),
        ];

        if (!checkoutUrl) {
            return Response.json(
                {
                    error: "No checkout-ready Shopify variants found",
                    variants,
                    checkoutUrl,
                    checkoutMode,
                    unmatchedSkus,
                    unavailableSkus,
                },
                { status: 409 },
            );
        }

        return Response.json({
            variants,
            checkoutUrl,
            checkoutMode,
            unmatchedSkus,
            unavailableSkus,
        });
    } catch (err) {
        console.error("[shopify/resolve-variants] Error:", err);
        return Response.json(
            { error: "Failed to resolve variants" },
            { status: 502 },
        );
    }
}
