import "server-only";

import type { CheckoutLineItem } from "@/lib/shopify";
import { createWholesaleDraftOrder } from "@/lib/shopify-draft-orders";
import { api } from "../../../convex/_generated/api";
import { getPortalConvex, getPortalConvexWriteToken } from "./convexClient";
import { ensurePortalShopifyCustomer, getPortalViewer } from "./server";

export async function resolveWholesaleCheckoutUrl(
    items: CheckoutLineItem[],
    attempt?: string,
): Promise<{ checkoutUrl: string; draftOrderId: string; totalTax: string } | null> {
    const viewer = await getPortalViewer();
    if (!viewer.clerkUserId && !viewer.clerkOrgId) return null;
    if (!viewer.clerkUserId || !viewer.clerkOrgId) throw Error("Select a wholesale account");

    const identity = await ensurePortalShopifyCustomer();
    if (identity.status !== "linked") throw Error("Wholesale identity unavailable");

    const account = await getPortalConvex().query(api.portal.getAccountByOrg, {
        writeToken: getPortalConvexWriteToken(),
        clerkOrgId: viewer.clerkOrgId,
    });

    if (!account) throw Error("Missing wholesale account");
    const draft = await createWholesaleDraftOrder({
        attempt,
        customerId: identity.shopifyCustomerId,
        lines: items.map((item) => ({
            variantId: item.variantId,
            quantity: item.quantity,
            ...(attempt ? { unitPrice: item.unitPrice } : {}),
        })),
        accountNumber: account?.accountNumber,
        companyName: account?.companyName,
    });

    return {
        checkoutUrl: draft.invoiceUrl,
        draftOrderId: draft.draftOrderId,
        totalTax: draft.totalTax,
    };
}
