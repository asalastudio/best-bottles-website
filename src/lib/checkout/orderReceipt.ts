import { api } from "../../../convex/_generated/api";
import { adminGraphQL } from "../shopify";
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
export async function receivePaidOrder(order: PaidOrder) {
    if (order.test || order.cancelled_at || order.financial_status !== "paid" || !order.id || !order.line_items?.length)
        return;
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
