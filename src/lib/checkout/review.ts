import { blockedVariant, fixtureProduct, replacements } from "../../../convex/lib/checkoutPolicy";
import { api } from "../../../convex/_generated/api";
import { getPortalConvex, getPortalConvexWriteToken } from "../portal/convexClient";
import { resolveCheckoutVariantsByIds } from "../shopify";
import { resolveQuotedUnitPrice } from "../volumePricing";

export type RequestLine = {
    sku: string;
    pairedSkus?: string[];
    shopifyVariantId?: string | null;
    quantity: number;
    websiteSku?: string | null;
    unitPrice?: number | null;
};
export function validLines(lines: RequestLine[]) {
    return (
        Array.isArray(lines) &&
        lines.length > 0 &&
        lines.length <= 100 &&
        lines.every(
            (l) =>
                l &&
                typeof l.sku === "string" &&
                l.sku.trim() &&
                l.sku.length <= 160 &&
                (l.pairedSkus === undefined ||
                    (Array.isArray(l.pairedSkus) &&
                        l.pairedSkus.length <= 100 &&
                        l.pairedSkus.every((s: string) => typeof s === "string"))) &&
                Number.isSafeInteger(l.quantity) &&
                l.quantity > 0 &&
                l.quantity <= 1000000 &&
                typeof l.shopifyVariantId === "string" &&
                (!l.shopifyVariantId || /^(gid:\/\/shopify\/ProductVariant\/)?\d+$/.test(l.shopifyVariantId)),
        )
    );
}

export async function reviewLines(lines: RequestLine[], wholesale: boolean) {
    const ids = lines.map((l) => l.shopifyVariantId?.split("/").pop() ?? "");
    const states = await resolveCheckoutVariantsByIds(ids.filter((id) => id && !blockedVariant(id)));
    const alternatives = Array.from(new Set(ids.flatMap((id) => replacements.get(id) ?? [])));
    const records = await getPortalConvex().query(api.portal.checkoutCatalog, {
        writeToken: getPortalConvexWriteToken(),
        ids: [...ids, ...alternatives],
    });
    return lines.map((line, i) => {
        const variantId = ids[i],
            state = states.find((s) => s.variantId === variantId),
            p = records[i];
        const quantity = line.quantity;
        const fail = (reason: string, limit?: number) => ({
            sku: line.sku,
            variantId,
            quantity,
            reason,
            suggestions: (replacements.get(variantId) ?? []).flatMap((id) => {
                const target = records[ids.length + alternatives.indexOf(id)];
                if (!target?.slug || !target.websiteSku || target.shopifySellable !== true) return [];
                return [
                    {
                        url:
                            "/products/" +
                            encodeURIComponent(target.slug) +
                            "?sku=" +
                            encodeURIComponent(target.websiteSku),
                        label: [target.color, target.websiteSku].filter(Boolean).join(" · "),
                    },
                ];
            }),
            limit,
            cents: 0,
        });
        if (
            blockedVariant(variantId) ||
            !p ||
            !state ||
            state.productId === fixtureProduct ||
            !state.sku ||
            ![p.graceSku, p.websiteSku].includes(line.sku) ||
            ![p.graceSku, p.websiteSku].includes(state.sku) ||
            (line.websiteSku && line.websiteSku !== p.websiteSku) ||
            p.websiteSku?.includes("__RETIRED__") ||
            p.category === "Internal" ||
            (p.parent && p.parent.split("/").pop() !== state.productId)
        )
            return fail("Select the current product and confirm its finish.");
        if (ids.indexOf(variantId) !== ids.lastIndexOf(variantId))
            return fail("Combine duplicate quantities before checkout.");
        if (
            p.shopifySellable !== true ||
            !state.available ||
            /discontinued|out of stock|sold out|retired/i.test(p.stockStatus ?? "")
        )
            return fail("Unavailable. Save this item for later.");
        if (state.maxOrderableQuantity == null) return fail("Stock needs verification.");
        if (quantity > state.maxOrderableQuantity)
            return fail("Reduce quantity or save for later.", state.maxOrderableQuantity);
        const price = Number(state.price);
        if (
            !Number.isFinite(price) ||
            price <= 0 ||
            !p.webPrice1pc ||
            Math.round(price * 100) !== Math.round(p.webPrice1pc * 100)
        )
            return fail("Price needs verification.");
        const approved = wholesale ? resolveQuotedUnitPrice(quantity, p) : price;
        if (!approved || approved <= 0) return fail("Price needs verification.");
        return {
            variantId,
            sku: p.graceSku,
            quantity,
            cents: Math.round(approved * 100),
            reason: "",
            suggestions: [],
            limit: state.maxOrderableQuantity,
        };
    });
}
