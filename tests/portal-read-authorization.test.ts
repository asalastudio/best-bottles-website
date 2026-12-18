// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../convex/schema";
import * as portal from "../convex/portal";
import { api } from "../convex/_generated/api";

const modules = import.meta.glob("../convex/**/*.ts");
const TOKEN = "synthetic-server-token";
const ORG = "org_victim";
const OTHER = "org_other";
const endpoints = [
    "checkoutCatalog","checkoutReference","checkoutReceipt",
    "getShellData", "getAccountByOrg", "listPortalAccounts", "getAccountByShopifyCustomerId",
    "getDashboardData", "listOrdersByOrg", "getOrderForOrg", "listDraftsByOrg",
    "listGraceProjectsByOrg", "getGraceWorkspaceByOrg", "getDraftById", "getTeamHubQueues",
] as const;
beforeEach(() => vi.stubEnv("BEST_BOTTLES_CONVEX_WRITE_TOKEN", TOKEN));
afterEach(() => vi.unstubAllEnvs());

async function fixture(t: ReturnType<typeof convexTest>) {
    return t.run(async (ctx) => {
        for (const org of [ORG, OTHER]) {
            await ctx.db.insert("portalAccounts", {
                clerkOrgId: org, accountNumber: `fixture-${org}`, companyName: `Fixture ${org}`,
                tier: "Wholesale", accountManager: "Test", taxExempt: false, memberSince: "2026",
                billingEmail: `${org}@example.test`, shopifyCustomerId: `customer-${org}`,
            });
            await ctx.db.insert("portalOrders", {
                clerkOrgId: org, orderId: `order-${org}`, status: "processing", orderDate: 1000,
                lineItems: [{ sku: "FIXTURE", description: "Synthetic bottle", quantity: 12 }],
            });
            await ctx.db.insert("graceProjects", {
                clerkOrgId: org, name: `project-${org}`, savedBottles: [], createdAt: 1000, updatedAt: 1000,
            });
        }
        return ctx.db.insert("portalDrafts", {
            clerkOrgId: ORG, name: "Synthetic private draft", status: "draft",
            createdAt: 1000, updatedAt: 1000, lineItems: [],
        });
    });
}

function queryArgs(endpoint: typeof endpoints[number], draftId: Awaited<ReturnType<typeof fixture>>) {
    if (endpoint === "checkoutCatalog") return {ids:[]};
    if (endpoint === "checkoutReceipt") return {owner:"guest",key:"test"};
    if (endpoint === "checkoutReference") return {key:"test"};
    if (endpoint === "listPortalAccounts" || endpoint === "getTeamHubQueues") return {};
    if (endpoint === "getAccountByShopifyCustomerId") return { shopifyCustomerId: `customer-${ORG}` };
    if (endpoint === "getDraftById") return { clerkOrgId: ORG, draftId };
    if (endpoint === "getOrderForOrg") return { clerkOrgId: ORG, orderId: `order-${ORG}` };
    return { clerkOrgId: ORG };
}

describe("all portal reads require the trusted server", () => {
    it("covers every exported portal query, including staff-wide reads", () => {
        const queries = Object.entries(portal).filter(([, value]) => "isQuery" in value).map(([name]) => name);
        expect(queries.sort()).toEqual([...endpoints].sort());
    });

    it.each(endpoints)("%s denies anonymous and signed-in forged scope", async (endpoint) => {
        const t = convexTest(schema, modules);
        const args = queryArgs(endpoint, await fixture(t));
        for (const caller of [t, t.withIdentity({ subject: "user_attacker", org_id: OTHER })]) {
            await expect(caller.query(api.portal[endpoint], args as never)).rejects.toThrow();
            await expect(caller.query(api.portal[endpoint], { ...args, writeToken: "wrong" } as never))
                .rejects.toThrow(/unauthorized_convex_write/);
        }
    });

    it.each(endpoints)("%s remains callable by the authenticated server", async (endpoint) => {
        const t = convexTest(schema, modules);
        const args = queryArgs(endpoint, await fixture(t));
        await expect(t.query(api.portal[endpoint], { ...args, writeToken: TOKEN } as never)).resolves.toBeDefined();
    });

    it.each(endpoints)("%s fails closed without a configured credential", async (endpoint) => {
        const t = convexTest(schema, modules);
        const args = queryArgs(endpoint, await fixture(t));
        vi.stubEnv("BEST_BOTTLES_CONVEX_WRITE_TOKEN", "");
        await expect(t.query(api.portal[endpoint], { ...args, writeToken: TOKEN } as never))
            .rejects.toThrow(/convex_write_token_not_configured/);
    });

    it("keeps customer reads inside the server-resolved organization", async () => {
        const t = convexTest(schema, modules);
        const draftId = await fixture(t);
        const scope = { writeToken: TOKEN, clerkOrgId: OTHER };
        expect((await t.query(api.portal.getAccountByOrg, scope))?.clerkOrgId).toBe(OTHER);
        expect((await t.query(api.portal.listOrdersByOrg, scope)).map((o) => o.orderId)).toEqual([`order-${OTHER}`]);
        expect(await t.query(api.portal.getOrderForOrg, { ...scope, orderId: `order-${ORG}` })).toBeNull();
        expect(await t.query(api.portal.getDraftById, { ...scope, draftId })).toBeNull();
        expect(await t.query(api.portal.listDraftsByOrg, scope)).toEqual([]);
        expect((await t.query(api.portal.listGraceProjectsByOrg, scope)).map((p) => p.name)).toEqual([`project-${OTHER}`]);
        const victim = await t.query(api.portal.listGraceProjectsByOrg, { ...scope, clerkOrgId: ORG });
        expect((await t.query(api.portal.getGraceWorkspaceByOrg, { ...scope, projectId: victim[0]._id })).activeProject).toBeNull();
    });
});

it("allows only one creation and consumes only an exact order once",async()=>{
 const t=convexTest(schema,modules);
 const scope={writeToken:TOKEN,owner:"guest",key:"attempt"};
 const lines=[{variantId:"123",quantity:10,cents:550}];
 const claim=()=>t.mutation(api.portal.claimCheckout,{...scope,lines,fingerprint:"abc"});
 expect((await Promise.all([claim(),claim()])).filter(x=>x.created)).toHaveLength(1);
 await t.mutation(api.portal.recordCheckout,{writeToken:TOKEN,key:"attempt",reference:"cart",url:"https://shop.example/checkout"});
 const paid={writeToken:TOKEN,reference:"cart",order:"order1",currency:"USD",lines};
 await t.mutation(api.portal.confirmCheckout,{...paid,lines:[{...lines[0],quantity:1}]});
 expect(await t.query(api.portal.checkoutReceipt,scope)).toBeNull();
 await t.mutation(api.portal.confirmCheckout,paid);
 await t.mutation(api.portal.confirmCheckout,paid);
 expect(await t.query(api.portal.checkoutReceipt,scope)).toEqual(lines);
 expect(await t.query(api.portal.checkoutReceipt,{...scope,owner:"other"})).toBeNull();
 expect((await claim()).confirmed).toBe(true);
});

it("releases only the original unissued retail cart claim", async () => {
    const t = convexTest(schema, modules);
    const scope = { writeToken: TOKEN, owner: "guest", key: "retry" };
    const claim = () => t.mutation(api.portal.claimCheckout, {
        ...scope, lines: [{ variantId: "123", quantity: 40, cents: 147 }], fingerprint: "same",
    });
    const first = await claim();
    if (!first.claimId) throw Error("missing claim");
    const release = (claimId: typeof first.claimId, owner = "guest") =>
        t.mutation(api.portal.releaseUnissuedCart, { writeToken: TOKEN, claimId: claimId!, owner });
    expect(await release(first.claimId, "other")).toBe(false);
    expect(await release(first.claimId)).toBe(true);
    const retry = await claim();
    expect(retry.created).toBe(true);
    expect(await release(first.claimId)).toBe(false);
    await t.mutation(api.portal.recordCheckout, {
        writeToken: TOKEN, key: scope.key, reference: "cart", url: "https://shop.example/checkout",
    });
    expect(await release(retry.claimId)).toBe(false);
    expect((await claim()).created).toBe(false);
});
