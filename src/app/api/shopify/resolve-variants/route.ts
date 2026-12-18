import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { enforceGraceRateLimit } from "@/lib/graceRateLimitServer";
import { resolveWholesaleCheckoutUrl } from "@/lib/portal/wholesaleCheckout";
import { createStorefrontCartCheckout } from "@/lib/shopify";
import { getPortalViewer } from "@/lib/portal/server";
import { getPortalConvex, getPortalConvexWriteToken } from "@/lib/portal/convexClient";
import { api } from "../../../../../convex/_generated/api";
import { reviewLines, validLines, type RequestLine } from "@/lib/checkout/review";
import { claim, record, sign } from "@/lib/checkout/attempt";
import { ORDER_MINIMUM } from "@/lib/checkout";

const cookie = "bb-checkout-session";
const fail = (error: string, status = 409) => NextResponse.json({ error }, { status });
async function session(req: NextRequest) {
    const guest = req.cookies.get(cookie)?.value || randomUUID();
    const { clerkUserId, clerkOrgId } = await getPortalViewer();
    return {
        guest,
        owner: sign([guest, clerkUserId, clerkOrgId]),
        wholesale: !!clerkOrgId,
        missingOrg: !!clerkUserId && !clerkOrgId,
    };
}
export async function GET(req: NextRequest) {
    const { owner } = await session(req);
    const key = req.nextUrl.searchParams.get("attempt");
    if (!key || !/^[a-f0-9]{64}$/.test(key)) return fail("Invalid attempt", 400);
    const lines = await getPortalConvex().query(api.portal.checkoutReceipt, {
        writeToken: getPortalConvexWriteToken(),
        owner,
        key,
    });
    return NextResponse.json({ lines }, { headers: { "Cache-Control": "private, no-store" } });
}
export async function POST(req: NextRequest) {
    const rateLimited = await enforceGraceRateLimit(req, {
        route: "shopify-resolve-variants",
        limit: 60,
        windowMs: 60000,
    });
    if (rateLimited) return rateLimited;
    const body = await req.json().catch(() => null);
    const items: RequestLine[] = body?.items;
    if (!body?.revision || typeof body.revision !== "string" || body.revision.length > 100 || !validLines(items))
        return fail("Review the saved products and select current options.", 422);
    try {
        const { owner, guest, wholesale, missingOrg } = await session(req);
        if (missingOrg) return fail("Select your wholesale account before continuing.", 403);
        const review = await reviewLines(items, wholesale);
        const expires = body.token ? body.expires : Date.now() + 300000;
        const token = sign([owner, body.revision, items, review, expires]);
        const attempt = sign([owner, body.revision]);
        if (!body.token) {
            const res = NextResponse.json({ review, expires, token, attempt, wholesale });
            res.cookies.set(cookie, guest, {
                httpOnly: true,
                sameSite: "lax",
                secure: process.env.NODE_ENV === "production",
                path: "/",
                maxAge: 2592000,
            });
            return res;
        }
        if (token !== body.token || !(expires > Date.now())) return fail("Your cart or terms changed. Review again.");
        const selected = review.filter((x) => Array.isArray(body.selected) && body.selected.includes(x.variantId));
        if (!selected.length || selected.length !== body.selected.length || selected.some((x) => x.reason))
            return fail("Review unavailable items before continuing.", 422);
        const requested = items.filter((i) =>
            selected.some((x) => x.variantId === i.shopifyVariantId?.split("/").pop()),
        );
        if (requested.some((i) => i.pairedSkus?.some((s) => !requested.some((j) => j.sku === s))))
            return fail("Select complete builds.", 422);
        const accepted = await reviewLines(requested, wholesale);
        if (sign(accepted) !== sign(selected)) return fail("Selection changed. Review again.");
        if (selected.reduce((sum, x) => sum + x.cents * x.quantity, 0) < ORDER_MINIMUM * 100)
            return fail("Your selected items must total at least $50.", 422);
        const existing = await claim(attempt, owner, selected);
        if (!existing.created) {
            if (existing.confirmed) return fail("Order already confirmed. Refresh your cart.");
            if (existing.url) return NextResponse.json({ checkoutUrl: existing.url, attempt });
            return fail("Checkout pending verification. Your cart is saved.", 202);
        }
        const lines = selected.map((x) => ({ ...x, unitPrice: x.cents / 100 }));
        const draft = wholesale ? await resolveWholesaleCheckoutUrl(lines, attempt) : null;
        const cart = wholesale ? null : await createStorefrontCartCheckout(lines);
        if (!wholesale && !cart && "claimId" in existing && existing.claimId) {
            await getPortalConvex().mutation(api.portal.releaseUnissuedCart, {
                writeToken: getPortalConvexWriteToken(),
                claimId: existing.claimId,
                owner,
            });
            return fail("Shopify could not open checkout. Your cart is saved. Please try again.", 422);
        }
        const url = draft?.checkoutUrl || cart?.checkoutUrl;
        const ref = draft?.draftOrderId || cart?.cartId.split("?")[0].split("/").pop();
        if (!url || !ref) return fail("Shopify could not verify checkout. Your cart is saved.", 503);
        await record(attempt, ref, url);
        return NextResponse.json({ checkoutUrl: url, attempt });
    } catch {
        return fail("Checkout could not be verified. Keep your cart and contact support if this persists.", 503);
    }
}
