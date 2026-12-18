import { api } from "../../../convex/_generated/api";
import { adminGraphQL, getShopifyDomain } from "../shopify";
import { getPortalConvex, getPortalConvexWriteToken } from "../portal/convexClient";

type PaidOrder = {
    id: number | string;
    test?: boolean;
    cancelled_at?: string | null;
    financial_status: string;
    cart_token?: string;
    currency: string;
    note_attributes?: { name: string; value: string }[];
    line_items: { variant_id: number; quantity: number; price: string }[];
};
// A signed Shopify test payment can exercise receipt recovery only in a local
// sandbox. Never accept test orders in a deployed storefront.
async function allowTestReceipt(source: string | null) {
    const sandbox = process.env.SHOPIFY_PAYMENT_TEST_STORE;
    if (
        process.env.NODE_ENV !== "development" ||
        process.env.VERCEL ||
        !sandbox ||
        source !== sandbox ||
        getShopifyDomain() !== sandbox ||
        !/^[a-z0-9-]+\.myshopify\.com$/.test(sandbox) ||
        process.env.NEXT_PUBLIC_CONVEX_URL !== "https://helpful-elephant-638.convex.cloud"
    ) return false;

    const { shop } = await adminGraphQL<{ shop: { myshopifyDomain: string; plan: { partnerDevelopment: boolean } } }>(
        "query CheckoutSandbox { shop { myshopifyDomain plan { partnerDevelopment } } }",
        {},
    );
    return shop.myshopifyDomain === sandbox && shop.plan.partnerDevelopment === true;
}

export async function receivePaidOrder(order: PaidOrder, source: string | null = null) {
    if (order.cancelled_at || order.financial_status !== "paid" || !order.id || !order.line_items?.length)
        return;
    if (order.test && !(await allowTestReceipt(source))) return;
    const client = getPortalConvex(),
        writeToken = getPortalConvexWriteToken();
    let reference = order.cart_token;
    const key = order.note_attributes?.find((x) => x.name === "bb_attempt")?.value;
    if (key && /^[0-9a-f]{64}$/.test(key)) {
        const draft = await client.query(api.portal.checkoutReference, { key, writeToken });
        if (draft?.startsWith("gid://shopify/DraftOrder/")) {
            const result = await adminGraphQL<{ draftOrder: { order: { id: string } | null } | null }>(
                "query PaidDraft($id:ID!){draftOrder(id:$id){order{id}}}",
                { id: draft },
            );
            if (result.draftOrder?.order?.id !== "gid://shopify/Order/" + order.id) return;
            reference = draft;
        }
    }
    if (!reference) return;
    await client.mutation(api.portal.confirmCheckout, {
        writeToken,
        reference,
        order: String(order.id),
        currency: order.currency,
        lines: order.line_items.map((l) => ({
            variantId: String(l.variant_id),
            quantity: l.quantity,
            cents: Math.round(Number(l.price) * 100),
        })),
    });
}
