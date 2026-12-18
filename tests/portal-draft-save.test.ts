import { beforeEach, expect, it, vi } from "vitest";
import { setDraftLinesForViewer } from "@/lib/portal/draftEditor";

const { query, mutation } = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn() }));
vi.mock("@/lib/portal/convexClient", () => ({
    getPortalConvex: () => ({ query, mutation }),
    getPortalConvexWriteToken: () => "test",
}));
vi.mock("@/lib/portal/server", () => ({
    requirePortalViewer: async () => ({ clerkOrgId: "test-org" }),
}));

const valid = { sku: "SLIM", quantity: 12 };
beforeEach(() => {
    vi.clearAllMocks();
    query.mockImplementation((_, { sku }) =>
        sku === "MISSING" ? null : { product: {
            websiteSku: sku, itemName: sku, webPrice1pc: sku === "UNPRICED" ? null : 1.4,
        } });
    mutation.mockResolvedValue({ lineCount: 1, totalAmount: 16.8 });
});

it.each([
    ["MISSING", 2, "unknown_sku"],
    ["UNPRICED", 2, "no_price"],
    ["OTHER", 0, "invalid_quantity"],
    ["OTHER", 1.5, "invalid_quantity"],
] as const)("preserves the saved draft if %s x %s fails", async (sku, quantity, reason) => {
    const result = await setDraftLinesForViewer("draft", [valid, { sku, quantity }]);
    expect(result.rejected).toEqual([{ ok: false, sku, reason }]);
    expect(mutation).not.toHaveBeenCalled();
});

it("saves corrected lines once at server prices", async () => {
    const result = await setDraftLinesForViewer("draft", [valid]);
    expect(result.rejected).toEqual([]);
    expect(mutation).toHaveBeenCalledTimes(1);
    expect(mutation.mock.calls[0][1].lineItems).toEqual([expect.objectContaining({ ...valid, unitPrice: 1.4 })]);
});
