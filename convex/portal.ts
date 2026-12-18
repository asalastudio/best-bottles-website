import { mutation } from "./_generated/server";
import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { serverQuery, verifyWriteToken } from "./portalAuth";
import { orderStatusFromEvidence, sameSourceValue } from "./lib/shopifyOrderTruth";
import { accountCertificateStatus } from "./certificateWorkflow";
import { reconcileAddressIdentity, saveAddressReconciliation } from "./lib/portalAccountFoundation";
import { captureServerEvent, distinctIdFor } from "./posthog";

function visibleOrderStatus(order: Doc<"portalOrders">) {
    return order.source === "shopify" && order.sourceUpdatedAt === undefined ? "unknown" as const : order.status;
}

function orderTotal(order: Doc<"portalOrders">): number | null {
    if (typeof order.totalAmount === "number") return order.totalAmount;

    let total = 0;
    let hasPrices = false;
    for (const item of order.lineItems) {
        if (typeof item.unitPrice === "number") {
            total += item.unitPrice * item.quantity;
            hasPrices = true;
        }
    }

    return hasPrices ? total : null;
}

function orderItemCount(order: Doc<"portalOrders">): number {
    return order.lineItems.reduce((sum, item) => sum + item.quantity, 0);
}

function draftTotal(draft: Doc<"portalDrafts">): number | null {
    if (typeof draft.totalAmount === "number") return draft.totalAmount;

    let total = 0;
    let hasPrices = false;
    for (const item of draft.lineItems) {
        if (typeof item.unitPrice === "number") {
            total += item.unitPrice * item.quantity;
            hasPrices = true;
        }
    }

    return hasPrices ? total : null;
}

function sortByNewest<T extends { updatedAt?: number; orderDate?: number; createdAt?: number }>(items: T[]): T[] {
    return [...items].sort((a, b) => {
        const aTime = a.updatedAt ?? a.orderDate ?? a.createdAt ?? 0;
        const bTime = b.updatedAt ?? b.orderDate ?? b.createdAt ?? 0;
        return bTime - aTime;
    });
}

export const getShellData = serverQuery({
    args: { clerkOrgId: v.string() },
    handler: async (ctx, args) => {
        const account = await ctx.db
            .query("portalAccounts")
            .withIndex("by_clerkOrgId", (q) => q.eq("clerkOrgId", args.clerkOrgId))
            .unique();

        const orders = await ctx.db
            .query("portalOrders")
            .withIndex("by_orgId", (q) => q.eq("clerkOrgId", args.clerkOrgId))
            .collect();

        const drafts = await ctx.db
            .query("portalDrafts")
            .withIndex("by_orgId", (q) => q.eq("clerkOrgId", args.clerkOrgId))
            .collect();

        return {
            account: await accountCertificateStatus(ctx, account),
            inTransitCount: orders.filter((order) => visibleOrderStatus(order) === "in_transit").length,
            draftCount: drafts.filter((draft) => draft.status !== "submitted").length,
        };
    },
});

export const getAccountByOrg = serverQuery({
    args: { clerkOrgId: v.string() },
    handler: async (ctx, args) => {
        const account = await ctx.db
            .query("portalAccounts")
            .withIndex("by_clerkOrgId", (q) => q.eq("clerkOrgId", args.clerkOrgId))
            .unique();
        return accountCertificateStatus(ctx, account);
    },
});

/** Every wholesale account. Staff-only — the caller must gate before using it. */
export const listPortalAccounts = serverQuery({
    args: {},
    handler: async (ctx) => {
        const accounts = await ctx.db.query("portalAccounts").collect();
        return Promise.all(accounts.sort((a, b) => a.companyName.localeCompare(b.companyName)).map(account => accountCertificateStatus(ctx, account))).then(rows => rows.filter((row): row is NonNullable<typeof row> => row !== null));
    },
});

// ─── Account provisioning ───────────────────────────────────────────────────

/**
 * Create or update the wholesale account behind a Clerk organization.
 *
 * Accounts were previously inserted by hand into the Convex dashboard, which
 * left no way to onboard one from code and no record of the shape a valid
 * account takes. Upsert rather than insert so re-running with the same org is
 * safe, and so `shopifyCustomerId` — once linked — is never clobbered by a
 * later detail edit.
 */
export const upsertPortalAccount = mutation({
    args: {
        writeToken: v.string(),
        clerkOrgId: v.string(),
        accountNumber: v.string(),
        companyName: v.string(),
        tier: v.string(),
        accountManager: v.string(),
        netTerms: v.optional(v.string()),
        memberSince: v.string(),
        taxExempt: v.optional(v.boolean()),
        billingEmail: v.optional(v.string()),
    },
    handler: async (ctx, args) => {
        verifyWriteToken(args.writeToken);

        const existing = await ctx.db
            .query("portalAccounts")
            .withIndex("by_clerkOrgId", (q) => q.eq("clerkOrgId", args.clerkOrgId))
            .unique();

        const fields = {
            profileStatus: "complete" as const,
            accountNumber: args.accountNumber,
            companyName: args.companyName,
            tier: args.tier,
            accountManager: args.accountManager,
            netTerms: args.netTerms,
            memberSince: args.memberSince,
            billingEmail: args.billingEmail,
        };

        if (existing) {
            // taxExempt is owned by the certificate flow once an account exists —
            // an admin edit must not silently grant or revoke an exemption.
            await ctx.db.patch(existing._id, fields);
            return { accountId: existing._id, created: false };
        }

        const accountId = await ctx.db.insert("portalAccounts", {
            clerkOrgId: args.clerkOrgId,
            taxExempt: args.taxExempt ?? false,
            ...fields,
        });

        return { accountId, created: true };
    },
});

// ─── Identity bridge (Clerk org ↔ Shopify customer) ─────────────────────────

// Reverse lookup for Shopify webhooks, which arrive carrying a customer ID and
// no notion of a Clerk organization.
export const getAccountByShopifyCustomerId = serverQuery({
    args: { shopifyCustomerId: v.string() },
    handler: async (ctx, args) => {
        return await ctx.db
            .query("portalAccounts")
            .withIndex("by_shopifyCustomerId", (q) =>
                q.eq("shopifyCustomerId", args.shopifyCustomerId),
            )
            .unique();
    },
});

/**
 * Bind a wholesale account to the Shopify customer record that will carry its
 * tax exemption.
 *
 * Re-linking to a DIFFERENT customer is refused: an approved resale certificate
 * is written onto the Shopify customer, so silently repointing the account would
 * strand the exemption on the old record and leave the new one taxable — or, in
 * the other direction, hand exemption to a record nobody approved. Unlinking is a
 * deliberate, separate act.
 */
export const linkShopifyCustomer = mutation({
    args: {
        writeToken: v.string(),
        clerkOrgId: v.string(),
        shopifyCustomerId: v.string(),
        billingEmail: v.string(),
        clerkUserId: v.optional(v.string()),
    },
    handler: async (ctx, args) => {
        verifyWriteToken(args.writeToken);

        const account = await ctx.db
            .query("portalAccounts")
            .withIndex("by_clerkOrgId", (q) => q.eq("clerkOrgId", args.clerkOrgId))
            .unique();

        if (!account) throw new Error("portal_account_not_found");

        if (
            account.shopifyCustomerId &&
            account.shopifyCustomerId !== args.shopifyCustomerId
        ) {
            throw new Error("shopify_customer_already_linked");
        }

        // Another org holding this customer would mean two accounts sharing one
        // exemption; the reverse index makes that cheap to rule out.
        const conflicting = await ctx.db
            .query("portalAccounts")
            .withIndex("by_shopifyCustomerId", (q) =>
                q.eq("shopifyCustomerId", args.shopifyCustomerId),
            )
            .unique();

        if (conflicting && conflicting.clerkOrgId !== args.clerkOrgId) {
            throw new Error("shopify_customer_claimed_by_another_account");
        }

        await ctx.db.patch(account._id, {
            shopifyCustomerId: args.shopifyCustomerId,
            billingEmail: args.billingEmail,
            shopifyCustomerLinkedAt: account.shopifyCustomerLinkedAt ?? Date.now(),
            shopifyCustomerLinkedBy: account.shopifyCustomerLinkedBy ?? args.clerkUserId,
        });

        await reconcileAddressIdentity(ctx, account, args.shopifyCustomerId);
        return {
            accountId: account._id,
            shopifyCustomerId: args.shopifyCustomerId,
            alreadyLinked: account.shopifyCustomerId === args.shopifyCustomerId,
        };
    },
});

export const getDashboardData = serverQuery({
    args: { clerkOrgId: v.string() },
    handler: async (ctx, args) => {
        const account = await ctx.db
            .query("portalAccounts")
            .withIndex("by_clerkOrgId", (q) => q.eq("clerkOrgId", args.clerkOrgId))
            .unique();

        const orders = sortByNewest(
            await ctx.db
                .query("portalOrders")
                .withIndex("by_orgId", (q) => q.eq("clerkOrgId", args.clerkOrgId))
                .collect()
        );

        const drafts = sortByNewest(
            (await ctx.db
                .query("portalDrafts")
                .withIndex("by_orgId", (q) => q.eq("clerkOrgId", args.clerkOrgId))
                .collect())
                // Archived drafts are kept for the record, not for the customer.
                .filter((draft) => !draft.archivedAt)
        );

        const now = new Date();
        const startOfYear = new Date(now.getFullYear(), 0, 1).getTime();

        const activeOrders = orders.filter(
            (order) => visibleOrderStatus(order) !== "delivered" && visibleOrderStatus(order) !== "cancelled"
        );
        const deliveredOrders = orders.filter((order) => visibleOrderStatus(order) === "delivered");
        const ytdSpend = deliveredOrders.reduce(
            (sum, order) => sum + (order.orderDate >= startOfYear ? orderTotal(order) ?? 0 : 0),
            0
        );
        const unitsInFlight = activeOrders.reduce((sum, order) => sum + orderItemCount(order), 0);

        const recentOrders = deliveredOrders.slice(0, 3).map((order) => ({
            _id: order._id,
            orderId: order.orderId,
            orderDate: order.orderDate,
            totalAmount: orderTotal(order),
            itemCount: orderItemCount(order),
            primaryLineItem: order.lineItems[0] ?? null,
        }));

        const seenSkus = new Set<string>();
        const quickReorder = deliveredOrders
            .flatMap((order) =>
                order.lineItems.map((lineItem) => ({
                    sku: lineItem.sku,
                    description: lineItem.description,
                    quantity: lineItem.quantity,
                    orderDate: order.orderDate,
                }))
            )
            .filter((lineItem) => {
                if (seenSkus.has(lineItem.sku)) return false;
                seenSkus.add(lineItem.sku);
                return true;
            })
            .slice(0, 3);

        return {
            account: await accountCertificateStatus(ctx, account),
            stats: {
                ytdSpend,
                activeOrderCount: activeOrders.length,
                inTransitCount: orders.filter((order) => visibleOrderStatus(order) === "in_transit").length,
                unitsInFlight,
                // `availableCredit` used to be `100_000 - ytdSpend`. There is no
                // credit facility and no net terms at Best Bottles, so that
                // number was invented in code and shown to customers as though
                // it were their line of credit. Count what is actually true
                // instead: work they have in progress.
                openDraftCount: drafts.filter((draft) => draft.status !== "submitted").length,
            },
            activeOrders: activeOrders.slice(0, 4).map((order) => ({
                _id: order._id,
                orderId: order.orderId,
                status: visibleOrderStatus(order),
                estimatedDelivery: order.estimatedDelivery ?? null,
                totalAmount: orderTotal(order),
                itemCount: orderItemCount(order),
                primaryLineItem: order.lineItems[0] ?? null,
            })),
            recentOrders,
            drafts: drafts.slice(0, 3).map((draft) => ({
                _id: draft._id,
                name: draft.name,
                status: draft.status,
                updatedAt: draft.updatedAt,
                lineItemCount: draft.lineItems.length,
                totalAmount: draftTotal(draft),
            })),
            quickReorder,
        };
    },
});

export const listOrdersByOrg = serverQuery({
    args: { clerkOrgId: v.string() },
    handler: async (ctx, args) => {
        const orders = sortByNewest(
            await ctx.db
                .query("portalOrders")
                .withIndex("by_orgId", (q) => q.eq("clerkOrgId", args.clerkOrgId))
                .collect()
        );

        return orders.map((order) => ({
            _id: order._id,
            orderId: order.orderId,
            status: visibleOrderStatus(order),
            orderDate: order.orderDate,
            estimatedDelivery: order.estimatedDelivery ?? null,
            carrier: order.carrier ?? null,
            trackingNumber: order.trackingNumber ?? null,
            totalAmount: orderTotal(order),
            itemCount: orderItemCount(order),
            primaryLineItem: order.lineItems[0] ?? null,
            lineItems: order.lineItems,
            source: order.source ?? null,
            sourceUpdatedAt: order.sourceUpdatedAt ?? null,
            shipmentSnapshotComplete: order.shipmentSnapshotComplete ?? false,
            sourceConflict: Boolean(order.orderSourceConflict || order.shipments?.some((s) => s.sourceConflict)),
            syncedAt: order.source === "shopify" ? order.updatedAt ?? null : null,
            shopifyFulfillmentStatus: order.shopifyFulfillmentStatus ?? null,
            shipments: order.shipments ?? [],
            shipTo: order.shipTo ?? null,
        }));
    },
});

/**
 * One order, for the customer's order page. Scoped like every other read here:
 * an order name belonging to another organization reads as absent rather than
 * as a permission error, which would confirm it exists.
 */
export const getOrderForOrg = serverQuery({
    args: { clerkOrgId: v.string(), orderId: v.string() },
    handler: async (ctx, args) => {
        const order = await ctx.db
            .query("portalOrders")
            .withIndex("by_orderId", (q) => q.eq("orderId", args.orderId))
            .first();
        if (!order || order.clerkOrgId !== args.clerkOrgId) return null;

        return {
            _id: order._id,
            orderId: order.orderId,
            status: visibleOrderStatus(order),
            orderDate: order.orderDate,
            estimatedDelivery: order.estimatedDelivery ?? null,
            carrier: order.carrier ?? null,
            trackingNumber: order.trackingNumber ?? null,
            totalAmount: orderTotal(order),
            itemCount: orderItemCount(order),
            lineItems: order.lineItems,
            sourceUpdatedAt: order.sourceUpdatedAt ?? null,
            shipmentSnapshotComplete: order.shipmentSnapshotComplete ?? false,
            sourceConflict: Boolean(order.orderSourceConflict || order.shipments?.some((s) => s.sourceConflict)),
            syncedAt: order.source === "shopify" ? order.updatedAt ?? null : null,
            shopifyFulfillmentStatus: order.shopifyFulfillmentStatus ?? null,
            shipments: order.shipments ?? [],
            shipTo: order.shipTo ?? null,
            source: order.source ?? null,
            updatedAt: order.updatedAt ?? null,
        };
    },
});

export const listDraftsByOrg = serverQuery({
    args: { clerkOrgId: v.string() },
    handler: async (ctx, args) => {
        const drafts = sortByNewest(
            (await ctx.db
                .query("portalDrafts")
                .withIndex("by_orgId", (q) => q.eq("clerkOrgId", args.clerkOrgId))
                .collect())
                // Archived drafts are kept for the record, not for the customer.
                .filter((draft) => !draft.archivedAt)
        );

        return drafts.map((draft) => ({
            _id: draft._id,
            name: draft.name,
            status: draft.status,
            createdAt: draft.createdAt,
            updatedAt: draft.updatedAt,
            totalAmount: draftTotal(draft),
            lineItems: draft.lineItems,
            lineItemCount: draft.lineItems.length,
        }));
    },
});

export const createDraft = mutation({
    args: {
        writeToken: v.string(),
        clerkOrgId: v.string(),
        name: v.optional(v.string()),
    },
    handler: async (ctx, args) => {
        verifyWriteToken(args.writeToken);

        const now = Date.now();
        const draftId = await ctx.db.insert("portalDrafts", {
            clerkOrgId: args.clerkOrgId,
            name: args.name?.trim() || `Draft ${new Date(now).toLocaleDateString("en-US")}`,
            status: "draft",
            lineItems: [],
            totalAmount: 0,
            createdAt: now,
            updatedAt: now,
        });

        return { draftId };
    },
});

export const createDraftFromOrder = mutation({
    args: {
        writeToken: v.string(),
        clerkOrgId: v.string(),
        orderId: v.string(),
    },
    handler: async (ctx, args) => {
        verifyWriteToken(args.writeToken);

        const sourceOrder = await ctx.db
            .query("portalOrders")
            .withIndex("by_orderId", (q) => q.eq("orderId", args.orderId))
            .unique();

        if (!sourceOrder || sourceOrder.clerkOrgId !== args.clerkOrgId) {
            throw new Error("Order not found for this organization.");
        }

        const now = Date.now();
        const draftId = await ctx.db.insert("portalDrafts", {
            clerkOrgId: args.clerkOrgId,
            name: `Reorder ${sourceOrder.orderId}`,
            status: "draft",
            lineItems: sourceOrder.lineItems,
            totalAmount: orderTotal(sourceOrder) ?? 0,
            createdAt: now,
            updatedAt: now,
        });

        return { draftId };
    },
});

export const listGraceProjectsByOrg = serverQuery({
    args: { clerkOrgId: v.string() },
    handler: async (ctx, args) => {
        const projects = sortByNewest(
            await ctx.db
                .query("graceProjects")
                .withIndex("by_orgId", (q) => q.eq("clerkOrgId", args.clerkOrgId))
                .collect()
        );

        return projects.map((project) => ({
            _id: project._id,
            name: project.name,
            updatedAt: project.updatedAt,
            createdAt: project.createdAt,
            savedBottleCount: project.savedBottles.length,
            savedBottles: project.savedBottles,
            convexConversationId: project.convexConversationId ?? null,
        }));
    },
});

export const getGraceWorkspaceByOrg = serverQuery({
    args: {
        clerkOrgId: v.string(),
        projectId: v.optional(v.id("graceProjects")),
    },
    handler: async (ctx, args) => {
        const projects = sortByNewest(
            await ctx.db
                .query("graceProjects")
                .withIndex("by_orgId", (q) => q.eq("clerkOrgId", args.clerkOrgId))
                .collect()
        );

        const activeProject =
            (args.projectId
                ? projects.find((project) => project._id === args.projectId)
                : projects[0]) ?? null;

        return {
            projects: projects.map((project) => ({
                _id: project._id,
                name: project.name,
                updatedAt: project.updatedAt,
                createdAt: project.createdAt,
                savedBottleCount: project.savedBottles.length,
                savedBottles: project.savedBottles,
                convexConversationId: project.convexConversationId ?? null,
            })),
            activeProject: activeProject
                ? {
                    _id: activeProject._id,
                    name: activeProject.name,
                    updatedAt: activeProject.updatedAt,
                    createdAt: activeProject.createdAt,
                    savedBottleCount: activeProject.savedBottles.length,
                    savedBottles: activeProject.savedBottles,
                    convexConversationId: activeProject.convexConversationId ?? null,
                }
                : null,
        };
    },
});

export const createGraceProject = mutation({
    args: {
        writeToken: v.string(),
        clerkOrgId: v.string(),
        name: v.optional(v.string()),
    },
    handler: async (ctx, args) => {
        verifyWriteToken(args.writeToken);

        const now = Date.now();
        const projectId = await ctx.db.insert("graceProjects", {
            clerkOrgId: args.clerkOrgId,
            name: args.name?.trim() || `Packaging Project ${new Date(now).toLocaleDateString("en-US")}`,
            savedBottles: [],
            createdAt: now,
            updatedAt: now,
        });

        return { projectId };
    },
});

export const saveBottleToGraceProject = mutation({
    args: {
        writeToken: v.string(),
        clerkOrgId: v.string(),
        projectId: v.id("graceProjects"),
        bottle: v.object({
            description: v.string(),
            sku: v.optional(v.string()),
            notes: v.optional(v.string()),
        }),
    },
    handler: async (ctx, args) => {
        verifyWriteToken(args.writeToken);
        const project = await ctx.db.get(args.projectId);
        if (!project || project.clerkOrgId !== args.clerkOrgId) {
            throw new Error("Project not found for this organization.");
        }

        const savedBottles = project.savedBottles.filter((bottle) =>
            !args.bottle.sku || bottle.sku !== args.bottle.sku,
        );
        savedBottles.push(args.bottle);
        await ctx.db.patch(project._id, { savedBottles, updatedAt: Date.now() });
        return { projectId: project._id, savedBottleCount: savedBottles.length };
    },
});

export const renameGraceProject = mutation({
    args: {
        writeToken: v.string(),
        clerkOrgId: v.string(),
        projectId: v.id("graceProjects"),
        name: v.string(),
    },
    handler: async (ctx, args) => {
        verifyWriteToken(args.writeToken);

        const name = args.name.trim();
        if (!name) throw new Error("project_name_required");

        const project = await ctx.db.get(args.projectId);
        if (!project || project.clerkOrgId !== args.clerkOrgId) {
            throw new Error("Project not found for this organization.");
        }

        await ctx.db.patch(project._id, { name: name.slice(0, 120), updatedAt: Date.now() });
        return { projectId: project._id, name };
    },
});

// ─── Shopify order sync ─────────────────────────────────────────────────────

/**
 * Mirror one Shopify order into `portalOrders`.
 *
 * Called by the Shopify webhook route after it verifies the HMAC. Three rules
 * shape this:
 *
 *  1. **Orders are matched to an account, never to an email.** The owning org
 *     is resolved through `portalAccounts.by_shopifyCustomerId`, the bridge
 *     that already exists for exactly this purpose. An order from a retail
 *     buyer with no portal account is not an error — it is simply not a portal
 *     order, and is skipped.
 *  2. **Idempotent and ordered.** Shopify order and fulfillment versions are
 *     compared independently. Equal/older versions do not overwrite data or
 *     refresh its receipt time. The order id remains the unique row key.
 *  3. **Never overwrites QuickBooks history.** A row sourced from the
 *     historical book is left alone; the two sources share a table but not a
 *     record.
 */
export const upsertOrderFromShopify = mutation({
    args: {
        writeToken: v.string(),
        shopifyOrderId: v.string(),
        shopifyCustomerId: v.optional(v.string()),
        orderName: v.string(),
        orderDate: v.number(),
        sourceUpdatedAt: v.optional(v.number()),
        shopifyFulfillmentStatus: v.optional(v.union(v.string(), v.null())),
        shopifyCancelledAt: v.optional(v.number()),
        status: v.union(
            v.literal("processing"),
            v.literal("in_transit"),
            v.literal("delivered"),
            v.literal("cancelled"),
            v.literal("partially_fulfilled"),
            v.literal("label_created"),
            v.literal("delivery_problem"),
            v.literal("unknown"),
        ),
        lineItems: v.array(v.object({
            sku: v.string(),
            description: v.string(),
            quantity: v.number(),
            unitPrice: v.optional(v.number()),
        })),
        totalAmount: v.optional(v.number()),
        trackingNumber: v.optional(v.string()),
        carrier: v.optional(v.string()),
        estimatedDelivery: v.optional(v.string()),
        shipTo: v.optional(v.string()),
        shipments: v.optional(v.array(v.object({
            shopifyFulfillmentId: v.optional(v.string()),
            trackingNumber: v.optional(v.string()),
            carrier: v.optional(v.string()),
            trackingUrl: v.optional(v.string()),
            shipmentStatus: v.optional(v.string()),
            displayStatus: v.optional(v.string()),
            fulfillmentStatus: v.optional(v.string()),
            sourceUpdatedAt: v.optional(v.number()),
            fulfillmentCreatedAt: v.optional(v.number()),
            packages: v.optional(v.array(v.object({
                trackingNumber: v.optional(v.string()),
                trackingUrl: v.optional(v.string()),
                carrier: v.optional(v.string()),
            }))),

            shippedAt: v.optional(v.number()),
            estimatedDelivery: v.optional(v.string()),
            lineItems: v.optional(v.array(v.object({
                sku: v.string(),
                description: v.string(),
                quantity: v.number(),
            }))),
        }))),
    },
    returns: v.union(
        v.object({ skipped: v.string(), orderId: v.optional(v.id("portalOrders")) }),
        v.object({ updated: v.literal(true), orderId: v.id("portalOrders") }),
        v.object({ created: v.literal(true), orderId: v.id("portalOrders") }),
    ),
    handler: async (ctx, args) => {
        verifyWriteToken(args.writeToken);

        if (!args.shopifyCustomerId) {
            return { skipped: "no_customer" as const };
        }

        const account = await ctx.db
            .query("portalAccounts")
            .withIndex("by_shopifyCustomerId", (q) =>
                q.eq("shopifyCustomerId", args.shopifyCustomerId),
            )
            .first();

        if (!account) {
            // A retail purchase, or a wholesale customer whose Shopify record
            // has not been linked to an org yet. Not a failure.
            return { skipped: "no_portal_account" as const };
        }

        const existing = await ctx.db
            .query("portalOrders")
            .withIndex("by_shopifyOrderId", (q) => q.eq("shopifyOrderId", args.shopifyOrderId))
            .unique();
        if (existing?.source === "quickbooks") {
            return { skipped: "owned_by_quickbooks" as const, orderId: existing._id };
        }
        // Fail closed for old callers: receipt time is never a source version.
        if (args.sourceUpdatedAt === undefined || !Number.isFinite(args.sourceUpdatedAt)) {
            return { skipped: "missing_source_version" as const };
        }
        const replaceOrder = !existing || existing.sourceUpdatedAt === undefined
            || args.sourceUpdatedAt > existing.sourceUpdatedAt;
        const sameOrderVersion = args.sourceUpdatedAt === existing?.sourceUpdatedAt;
        const orderSourceConflict = replaceOrder ? false : Boolean(existing?.orderSourceConflict)
            || (sameOrderVersion && !sameSourceValue({
                orderId: existing!.orderId, orderDate: existing!.orderDate, lineItems: existing!.lineItems,
                totalAmount: existing!.totalAmount, shipTo: existing!.shipTo,
                shopifyFulfillmentStatus: existing!.shopifyFulfillmentStatus,
                shopifyCancelledAt: existing!.shopifyCancelledAt,
            }, {
                orderId: args.orderName, orderDate: args.orderDate, lineItems: args.lineItems,
                totalAmount: args.totalAmount, shipTo: args.shipTo,
                shopifyFulfillmentStatus: args.shopifyFulfillmentStatus,
                shopifyCancelledAt: args.shopifyCancelledAt,
            }));
        const orderConflictChanged = orderSourceConflict !== (existing?.orderSourceConflict ?? false);
        const shipments = [...(existing?.shipments ?? [])];
        let shipmentsChanged = false;
        for (const incoming of args.shipments ?? []) {
            if (!incoming.shopifyFulfillmentId || incoming.sourceUpdatedAt === undefined
                || !Number.isFinite(incoming.sourceUpdatedAt)) continue;
            const index = shipments.findIndex((s) => s.shopifyFulfillmentId === incoming.shopifyFulfillmentId);
            const previous = shipments[index];
            if (previous?.sourceUpdatedAt !== undefined && incoming.sourceUpdatedAt <= previous.sourceUpdatedAt) {
                // A collision is ambiguous, not a duplicate. Preserve source
                // values and mark uncertainty exactly once; never choose the
                // last-arriving same-version payload as authority.
                // REST has no GraphQL displayStatus field. Compare it only
                // when both sources supplied it; absence is not disagreement.
                const compareDisplay = previous.displayStatus !== undefined && incoming.displayStatus !== undefined;
                const previousSource = { ...previous, sourceConflict: undefined,
                    displayStatus: compareDisplay ? previous.displayStatus : undefined };
                const incomingSource = { ...incoming, displayStatus: compareDisplay ? incoming.displayStatus : undefined };
                if (incoming.sourceUpdatedAt === previous.sourceUpdatedAt && !previous.sourceConflict
                    && !sameSourceValue(previousSource, incomingSource)) {
                    shipments[index] = { ...previous, sourceConflict: true };
                    shipmentsChanged = true;
                } else if (incoming.sourceUpdatedAt === previous.sourceUpdatedAt && !previous.sourceConflict
                    && previous.displayStatus === undefined && incoming.displayStatus !== undefined) {
                    // Same-version equivalent evidence may enrich a missing
                    // source-specific field once; replays remain no-ops.
                    shipments[index] = { ...previous, displayStatus: incoming.displayStatus };
                    shipmentsChanged = true;
                }
                continue;
            }
            // An old order snapshot cannot resurrect a previously unseen old fulfillment.
            if (index < 0 && existing?.sourceUpdatedAt !== undefined
                && args.sourceUpdatedAt < existing.sourceUpdatedAt
                && incoming.sourceUpdatedAt <= existing.sourceUpdatedAt) continue;
            if (index < 0) shipments.push(incoming);
            else shipments[index] = incoming; // A strictly newer entity clears its conflict.
            shipmentsChanged = true;
        }
        // Missing/empty fulfillment arrays must not prove that the saved
        // delivered boxes cover a newly fulfilled remainder of this order.
        const incomingComplete = args.shipments !== undefined
            && (args.shipments.length > 0 || shipments.length === 0)
            && args.shipments.every((s) => s.shopifyFulfillmentId && s.sourceUpdatedAt !== undefined && Number.isFinite(s.sourceUpdatedAt));
        const shipmentSnapshotComplete = replaceOrder ? incomingComplete
            : existing?.shipmentSnapshotComplete === true || (sameOrderVersion && incomingComplete);
        const completenessChanged = shipmentSnapshotComplete !== (existing?.shipmentSnapshotComplete ?? false);
        if (existing && !replaceOrder && !shipmentsChanged && !completenessChanged && !orderConflictChanged) {
            return { skipped: "stale_or_duplicate" as const, orderId: existing._id };
        }
        const fulfillmentStatus = replaceOrder ? args.shopifyFulfillmentStatus : existing?.shopifyFulfillmentStatus;
        const cancelledAt = replaceOrder ? args.shopifyCancelledAt : existing?.shopifyCancelledAt;
        const primary = shipments.find((s) => s.fulfillmentStatus !== "cancelled" && s.trackingNumber)
            ?? shipments.find((s) => s.fulfillmentStatus !== "cancelled");
        const fields = {
            ...(replaceOrder ? {
                clerkOrgId: account.clerkOrgId,
                orderId: args.orderName,
                lineItems: args.lineItems,
                orderDate: args.orderDate,
                shipTo: args.shipTo,
                totalAmount: args.totalAmount,
                sourceUpdatedAt: args.sourceUpdatedAt,
                shopifyFulfillmentStatus: args.shopifyFulfillmentStatus,
                shopifyCancelledAt: args.shopifyCancelledAt,
            } : {
                clerkOrgId: existing!.clerkOrgId, orderId: existing!.orderId,
                lineItems: existing!.lineItems, orderDate: existing!.orderDate,
            }),
            status: orderSourceConflict || (!cancelledAt && shipments.some((s) => s.sourceConflict))
                ? "unknown" as const
                : orderStatusFromEvidence(Boolean(cancelledAt), fulfillmentStatus, shipments.map((s) => s.sourceUpdatedAt === undefined ? {} : s), shipmentSnapshotComplete),
            shipmentSnapshotComplete,
            orderSourceConflict,
            trackingNumber: primary?.trackingNumber,
            carrier: primary?.carrier,
            estimatedDelivery: primary?.estimatedDelivery,
            shipments,
            source: "shopify" as const,
            shopifyOrderId: args.shopifyOrderId,
            // Last accepted source evidence/conflict; exact retries do not refresh it.
            updatedAt: Date.now(),
        };
        if (existing) {
            await ctx.db.patch(existing._id, fields);
            return { updated: true as const, orderId: existing._id };
        }

        const orderId = await ctx.db.insert("portalOrders", fields);
        return { created: true as const, orderId };
    },
});

// ─── Draft editing ──────────────────────────────────────────────────────────

export const getDraftById = serverQuery({
    args: { clerkOrgId: v.string(), draftId: v.id("portalDrafts") },
    handler: async (ctx, args) => {
        const draft = await ctx.db.get(args.draftId);
        // Scoped read: a draft id from another organization must read as absent
        // rather than as a permission error, which would confirm it exists.
        if (!draft || draft.clerkOrgId !== args.clerkOrgId) return null;
        return draft;
    },
});

/**
 * Replace a draft's lines wholesale.
 *
 * Prices arrive already resolved because they must come from Convex on the
 * server, never from the browser — `unitPrice` becomes the Shopify price
 * override, so a client-supplied value is a way to buy at any price.
 *
 * A submitted draft is frozen: it records what was sent to Shopify, and
 * editing it after the fact would make the portal disagree with the order.
 */
export const setDraftLineItems = mutation({
    args: {
        writeToken: v.string(),
        clerkOrgId: v.string(),
        draftId: v.id("portalDrafts"),
        lineItems: v.array(v.object({
            sku: v.string(),
            description: v.string(),
            quantity: v.number(),
            unitPrice: v.optional(v.number()),
            shopifyVariantId: v.optional(v.string()),
        })),
    },
    handler: async (ctx, args) => {
        verifyWriteToken(args.writeToken);

        const draft = await ctx.db.get(args.draftId);
        if (!draft || draft.clerkOrgId !== args.clerkOrgId) {
            throw new Error("draft_not_found");
        }
        if (draft.status === "submitted") throw new Error("draft_already_submitted");

        for (const line of args.lineItems) {
            if (!Number.isFinite(line.quantity) || line.quantity < 1) {
                throw new Error("quantity_must_be_at_least_one");
            }
        }

        const totalAmount = args.lineItems.reduce(
            (sum, line) => sum + (line.unitPrice ?? 0) * line.quantity,
            0,
        );

        await ctx.db.patch(draft._id, {
            lineItems: args.lineItems,
            totalAmount,
            updatedAt: Date.now(),
        });

        return { lineCount: args.lineItems.length, totalAmount };
    },
});

/**
 * Record that a draft reached Shopify.
 *
 * Called only after `draftOrderCreate` succeeds, so the stored ids never claim
 * more than actually happened — the same rule the resale certificates follow
 * about Convex approval versus a real Shopify exemption.
 */
export const markDraftSubmitted = mutation({
    args: {
        writeToken: v.string(),
        clerkOrgId: v.string(),
        draftId: v.id("portalDrafts"),
        shopifyDraftOrderId: v.string(),
        shopifyDraftOrderName: v.string(),
        clerkUserId: v.string(),
    },
    handler: async (ctx, args) => {
        verifyWriteToken(args.writeToken);

        const draft = await ctx.db.get(args.draftId);
        if (!draft || draft.clerkOrgId !== args.clerkOrgId) {
            throw new Error("draft_not_found");
        }
        if (draft.status === "submitted") throw new Error("draft_already_submitted");

        await ctx.db.patch(draft._id, {
            status: "submitted",
            shopifyDraftOrderId: args.shopifyDraftOrderId,
            shopifyDraftOrderName: args.shopifyDraftOrderName,
            submittedAt: Date.now(),
            submittedBy: args.clerkUserId,
            updatedAt: Date.now(),
        });

        // The conversion the browser cannot honestly report. A client-side
        // "order sent" fires when the request leaves; this fires only once the
        // order actually reached Shopify and the draft was frozen against it.
        // Line count and value only — no SKUs, which the analytics privacy
        // layer deliberately keeps out of event properties.
        await captureServerEvent(ctx, {
            distinctId: distinctIdFor({ clerkOrgId: args.clerkOrgId, clerkUserId: args.clerkUserId }),
            event: "purchase_order_submitted",
            properties: {
                line_count: draft.lineItems.length,
                order_value: draft.totalAmount ?? 0,
                unit_count: draft.lineItems.reduce((n, line) => n + line.quantity, 0),
            },
        });

        return { draftId: draft._id, shopifyDraftOrderName: args.shopifyDraftOrderName };
    },
});

/**
 * Put a draft away.
 *
 * The two cases are genuinely different and deserve different fates:
 *
 *  - An UNSUBMITTED draft is a scratch document. Nothing downstream points at
 *    it, so it is deleted. A customer who made three reorder drafts by mistake
 *    wants them gone, not filed.
 *  - A SUBMITTED draft is the record of what was sent to Shopify. Deleting it
 *    would leave an order in Shopify with nothing in the portal explaining
 *    where it came from, so it is archived instead and disappears from the
 *    list without ceasing to exist.
 */
export const discardDraft = mutation({
    args: {
        writeToken: v.string(),
        clerkOrgId: v.string(),
        draftId: v.id("portalDrafts"),
        clerkUserId: v.string(),
    },
    returns: v.object({ outcome: v.union(v.literal("deleted"), v.literal("archived")) }),
    handler: async (ctx, args) => {
        verifyWriteToken(args.writeToken);

        const draft = await ctx.db.get(args.draftId);
        if (!draft || draft.clerkOrgId !== args.clerkOrgId) {
            throw new Error("draft_not_found");
        }

        if (draft.status === "submitted") {
            if (draft.archivedAt) return { outcome: "archived" as const };
            await ctx.db.patch(draft._id, {
                archivedAt: Date.now(),
                archivedBy: args.clerkUserId,
                updatedAt: Date.now(),
            });
            return { outcome: "archived" as const };
        }

        await ctx.db.delete(draft._id);
        return { outcome: "deleted" as const };
    },
});

const portalAddressValidator = v.object({
    contactName: v.string(),
    company: v.string(),
    phone: v.string(),
    address1: v.string(),
    address2: v.string(),
    city: v.string(),
    provinceCode: v.string(),
    zip: v.string(),
    countryCode: v.string(),
});

/**
 * Save where this account's orders ship to and bill from.
 *
 * Validation lives in src/lib/portal/address.ts and runs before this is
 * called; this writes what it is given, scoped to the caller's org. Passing no
 * billing address means "bill where you ship", which is the common case and is
 * stored as absence rather than as a duplicate of the shipping address — so a
 * later correction to the shipping address cannot leave a stale billing copy
 * behind it.
 */
export const saveAccountAddress = mutation({
    args: {
        writeToken: v.string(),
        clerkOrgId: v.string(),
        clerkUserId: v.string(),
        expectedVersion: v.number(),
        requestId: v.string(),
        shippingAddress: portalAddressValidator,
        billingAddress: v.optional(portalAddressValidator),
    },
    returns: v.null(),
    handler: async (ctx, args) => {
        verifyWriteToken(args.writeToken);

        const account = await ctx.db
            .query("portalAccounts")
            .withIndex("by_clerkOrgId", (q) => q.eq("clerkOrgId", args.clerkOrgId))
            .unique();
        if (!account) throw new Error("account_not_found");

        await saveAddressReconciliation(ctx, account, args);
        return null;
    },
});

/**
 * The numbers on the Team Hub's "Today" band.
 *
 * Every one of these is work waiting on a person, counted from the same tables
 * the queues themselves read — not a summary table that could drift from them.
 * Nothing here is estimated or projected: a staff dashboard that shows a
 * plausible number is worse than one that shows none, because a wrong zero
 * means nobody goes and looks.
 *
 * Staff-only. The caller must gate before using it.
 */
export const getTeamHubQueues = serverQuery({
    args: {},
    returns: v.object({
        certificatesAwaitingReview: v.number(),
        certificatesLapsed: v.number(),
        certificatesAwaitingShopifySync: v.number(),
        ordersSubmitted: v.number(),
        accountsWithoutShippingAddress: v.number(),
        accountsWithoutShopifyCustomer: v.number(),
        accountTotal: v.number(),
    }),
    handler: async (ctx) => {
        const [certificates, drafts, accounts] = await Promise.all([
            ctx.db.query("resaleCertificates").collect(),
            ctx.db.query("portalDrafts").collect(),
            ctx.db.query("portalAccounts").collect(),
        ]);

        const now = Date.now();

        return {
            certificatesAwaitingReview: certificates.filter((c) => c.status === "pending").length,
            // Approved but past its expiry: Shopify may still be exempting an
            // account that no longer holds a valid permit, which is the
            // expensive direction of this mistake.
            certificatesLapsed: certificates.filter(
                (c) => c.status === "approved" && c.expiresAt !== undefined && c.expiresAt < now,
            ).length,
            // Approved here but never written to Shopify — the account is still
            // being charged tax it should not be.
            certificatesAwaitingShopifySync: certificates.filter(
                (c) => c.status === "approved" && !c.shopifySyncedAt,
            ).length,
            // Orders the customer has sent that nobody has turned into a real
            // Shopify order yet.
            ordersSubmitted: drafts.filter((d) => d.status === "submitted" && !d.archivedAt).length,
            // An account with no address cannot submit an order at all, so this
            // is a silently stuck customer rather than a tidiness problem.
            accountsWithoutShippingAddress: accounts.filter((a) => !a.shippingAddress).length,
            accountsWithoutShopifyCustomer: accounts.filter((a) => !a.shopifyCustomerId).length,
            accountTotal: accounts.length,
        };
    },
});

// The idempotency claim precedes any external cart or invoice creation.
// An unknown result deliberately stays claimed until reconciled.
export const claimCheckout = mutation({
    args: {
        writeToken: v.string(),
        key: v.string(),
        owner: v.string(),
        fingerprint: v.string(),
        lines: v.array(v.object({ variantId: v.string(), quantity: v.number(), cents: v.number() })),
    },
    handler: async (ctx, { writeToken, ...input }) => {
        verifyWriteToken(writeToken);
        const existing = await ctx.db
            .query("checkoutAttempts")
            .withIndex("by_key", (q) => q.eq("key", input.key))
            .unique();
        if (existing) {
            if (existing.owner !== input.owner || existing.fingerprint !== input.fingerprint)
                throw Error("checkout_changed");
            return {
                created: false,
                url: existing.url,
                name: existing.name,
                reference: existing.reference,
                confirmed: !!existing.order,
            };
        }
        const claimId = await ctx.db.insert("checkoutAttempts", input);
        return { created: true, claimId };
    },
});
// Only the caller that failed before returning a retail checkout URL can
// release its own claim. A delayed retry must never erase a newer attempt.
export const releaseUnissuedCart = mutation({
    args: { writeToken: v.string(), claimId: v.id("checkoutAttempts"), owner: v.string() },
    handler: async (ctx, { writeToken, claimId, owner }) => {
        verifyWriteToken(writeToken);
        const row = await ctx.db.get(claimId);
        if (!row || row.owner !== owner || row.reference || row.url || row.order) return false;
        await ctx.db.delete(claimId);
        return true;
    },
});

export const recordCheckout = mutation({
    args: {
        writeToken: v.string(),
        key: v.string(),
        reference: v.string(),
        url: v.string(),
        name: v.optional(v.string()),
    },
    handler: async (ctx, { writeToken, key, ...result }) => {
        verifyWriteToken(writeToken);
        const attempt = await ctx.db
            .query("checkoutAttempts")
            .withIndex("by_key", (q) => q.eq("key", key))
            .unique();
        if (!attempt || (attempt.reference && attempt.reference !== result.reference)) throw Error("checkout_conflict");
        await ctx.db.patch(attempt._id, result);
    },
});
export const checkoutReceipt = serverQuery({
    args: { key: v.string(), owner: v.string() },
    handler: async (ctx, { key, owner }) => {
        const a = await ctx.db
            .query("checkoutAttempts")
            .withIndex("by_key", (q) => q.eq("key", key))
            .unique();
        return a?.owner === owner && a.order ? a.lines : null;
    },
});
export const confirmCheckout = mutation({
    args: {
        writeToken: v.string(),
        reference: v.string(),
        order: v.string(),
        currency: v.string(),
        lines: v.array(v.object({ variantId: v.string(), quantity: v.number(), cents: v.number() })),
    },
    handler: async (ctx, args) => {
        verifyWriteToken(args.writeToken);
        const a = await ctx.db
            .query("checkoutAttempts")
            .withIndex("by_reference", (q) => q.eq("reference", args.reference))
            .unique();
        if (!a || a.order || args.currency !== "USD") return;
        const used = await ctx.db
            .query("checkoutAttempts")
            .withIndex("by_order", (q) => q.eq("order", args.order))
            .first();
        if (used || args.lines.length !== a.lines.length) return;
        if (
            !a.lines.every((l) =>
                args.lines.some((r) => r.variantId === l.variantId && r.quantity === l.quantity && r.cents === l.cents),
            )
        )
            return;
        await ctx.db.patch(a._id, { order: args.order });
    },
});

export const checkoutCatalog = serverQuery({
    args: { ids: v.array(v.string()) },
    handler: async (ctx, { ids }) =>
        Promise.all(
            ids.map(async (id) => {
                const hits = await ctx.db
                    .query("products")
                    .withIndex("by_shopifyVariantId", (q) =>
                        q.eq("shopifyVariantId", "gid://shopify/ProductVariant/" + id),
                    )
                    .take(2);
                if (hits.length !== 1) return null;
                const p = hits[0];
                const group = p.productGroupId ? await ctx.db.get(p.productGroupId) : null;
                return {
                    slug: group?.slug,
                    color: p.color,
                    graceSku: p.graceSku,
                    websiteSku: p.websiteSku,
                    category: p.category,
                    parent: group?.shopifyProductId,
                    stockStatus: p.stockStatus,
                    shopifySellable: p.shopifySellable,
                    webPrice1pc: p.webPrice1pc,
                    webPrice10pc: p.webPrice10pc,
                    webPrice12pc: p.webPrice12pc,
                    priceTiers: p.priceTiers,
                };
            }),
        ),
});

export const checkoutReference = serverQuery({
    args: { key: v.string() },
    handler: async (ctx, { key }) =>
        (
            await ctx.db
                .query("checkoutAttempts")
                .withIndex("by_key", (q) => q.eq("key", key))
                .unique()
        )?.reference ?? null,
});
