import { createHmac } from "node:crypto";
import { api } from "../../../convex/_generated/api";
import { getPortalConvex, getPortalConvexWriteToken } from "../portal/convexClient";
import { getShopifyDomain } from "../shopify";

export function sign(value: unknown) {
    return createHmac("sha256", getPortalConvexWriteToken())
        .update(JSON.stringify(["checkout-v1", value]))
        .digest("hex");
}
export type AcceptedLine = { variantId: string; quantity: number; cents: number };
export function claim(key: string, owner: string, lines: AcceptedLine[]) {
    return getPortalConvex().mutation(api.portal.claimCheckout, {
        writeToken: getPortalConvexWriteToken(),
        owner,
        key,
        fingerprint: sign(lines),
        lines: lines.map(({ variantId, quantity, cents }) => ({ variantId, quantity, cents })),
    });
}
export function record(key: string, reference: string, url: string, name?: string) {
    const dest = new URL(url);
    if (
        !reference ||
        dest.protocol !== "https:" ||
        ![getShopifyDomain(), "checkout.shopify.com", "shop.app", process.env.SHOPIFY_CHECKOUT_HOST].includes(dest.host)
    )
        throw Error("Unexpected checkout destination");
    return getPortalConvex().mutation(api.portal.recordCheckout, {
        writeToken: getPortalConvexWriteToken(),
        key,
        reference,
        url,
        name,
    });
}
