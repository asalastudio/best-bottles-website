import { describe, expect, it } from "vitest";
import { prioritizeCapFinishMatches } from "@/lib/grace/toolGatewayServer";
import {
    executeGraceServerTool,
    normalizeGraceServerToolCall,
} from "../src/lib/grace/toolGatewayServer";
import { POST as graceToolsPost } from "../src/app/api/grace/tools/route";
import {
    executePublicGraceToolCall,
    parsePublicGraceToolCall,
} from "../src/lib/grace/publicToolCallServer";
import { getGraceRefineState } from "../src/lib/grace/refineState";
import { EMPTY_FILTERS } from "../src/lib/catalogFilters";

describe("provider-neutral Grace tool executor", () => {
    it("exports an injectable server executor", () => {
        expect(typeof executeGraceServerTool).toBe("function");
        expect(typeof graceToolsPost).toBe("function");
    });

    it("rejects a missing tool before accessing Convex", async () => {
        await expect(executeGraceServerTool({
            toolName: "" as never,
            parameters: {},
        })).rejects.toThrow("Missing tool_name");
    });

    it("maps shared presentation tools onto the same Convex-backed reads", () => {
        expect(normalizeGraceServerToolCall("displayCompatibility", { bottleSku: "GB9ML17" })).toEqual({
            toolName: "getBottleComponents",
            parameters: { bottleSku: "GB9ML17" },
        });
        expect(normalizeGraceServerToolCall("compareProducts", { query: "amber 9ml", family: "Cylinder" })).toEqual({
            toolName: "searchCatalog",
            parameters: { searchTerm: "amber 9ml", familyLimit: "Cylinder" },
        });
    });

    it("accepts the live CatalogFilters refineState on searchCatalog", () => {
        const refineState = getGraceRefineState(new URLSearchParams());
        expect(refineState.filters).toEqual(expect.objectContaining({
            rollerMaterials: [],
            shopCollection: null,
        }));
        const parsed = parsePublicGraceToolCall({
            tool_name: "searchCatalog",
            parameters: {
                searchTerm: "amber 9ml roll-on",
                categoryLimit: null,
                familyLimit: null,
                applicatorFilter: null,
                refineState,
            },
        });
        expect(parsed.refineState).toEqual(refineState);
        expect(parsed.gatewayParameters).toEqual(expect.objectContaining({ refineState }));
    });

    it("accepts shop collection and roller material facets inherited from the catalog URL", () => {
        const refineState = getGraceRefineState(new URLSearchParams("shop=roll-on-bottles&roller=metal"));
        const parsed = parsePublicGraceToolCall({
            tool_name: "searchCatalog",
            parameters: {
                searchTerm: "cylinder",
                categoryLimit: null,
                familyLimit: "Cylinder",
                applicatorFilter: null,
                refineState,
            },
        });
        expect(parsed.refineState?.filters.shopCollection).toBe("roll-on-bottles");
        expect(parsed.refineState?.filters.rollerMaterials).toEqual(["metal"]);
    });

    it("still rejects unknown refine facets and invalid roller or shop values", () => {
        const empty = getGraceRefineState(new URLSearchParams());
        const searchCatalog = (filters: Record<string, unknown>) => parsePublicGraceToolCall({
            tool_name: "searchCatalog",
            parameters: {
                searchTerm: "amber",
                categoryLimit: null,
                familyLimit: null,
                applicatorFilter: null,
                refineState: { ...empty, filters },
            },
        });
        expect(() => searchCatalog({ ...EMPTY_FILTERS, mysteryFacet: [] })).toThrow("undeclared fields");
        expect(() => searchCatalog({ ...EMPTY_FILTERS, rollerMaterials: ["glass"] })).toThrow("rollerMaterials is invalid");
        expect(() => searchCatalog({ ...EMPTY_FILTERS, shopCollection: "not-a-shop" })).toThrow("shopCollection is invalid");
    });

    it("rejects undeclared public registry arguments before executing a tool", () => {
        expect(() => parsePublicGraceToolCall({
            tool_name: "getFamilyOverview",
            parameters: { family: "Cylinder", bypass: true },
        })).toThrow("Invalid parameters");
    });

    it("strictly bounds retained public compatibility aliases", () => {
        expect(() => parsePublicGraceToolCall({
            tool_name: "getProductsForComparison",
            parameters: { graceSkus: Array.from({ length: 50 }, (_, index) => `SKU-${index}`) },
        })).toThrow("too many items");
    });

    it("applies the shared public authorization policy to browser tool calls", async () => {
        const execute = async () => ({ shouldNotRun: true });
        await expect(executePublicGraceToolCall({
            tool_name: "listGraceProjects",
            parameters: {},
        }, "request-test", execute)).rejects.toThrow("missing_scope:customer_project.read.self");
    });
});


it("keeps refinement verification separate from raw row requests at the public boundary", () => {
    const base = { searchTerm: "catalog refinement", returnRaw: true, refineState: getGraceRefineState(new URLSearchParams("threads=specialty")) };
    const parsed = parsePublicGraceToolCall({ tool_name: "searchCatalog", parameters: { ...base, verifyRefinements: true } });
    expect(parsed.gatewayParameters.verifyRefinements).toBe(true);
    expect(() => parsePublicGraceToolCall({ tool_name: "searchCatalog", parameters: { ...base, verifyRefinements: "true" } })).toThrow("verifyRefinements must be boolean");
});

describe("prioritizeCapFinishMatches", () => {
    it("floats exact cap finish matches ahead of unrelated caps while keeping relative order", () => {
        const rows = [
            { websiteSku: "GBCyl9RollBlkDot", capColor: "Black with Dots", itemName: "9 ml Cylinder Roll-On Black with Dots" },
            { websiteSku: "GBCyl9RollShnGl", capColor: "Shiny Gold", itemName: "9 ml Cylinder Roll-On Shiny Gold" },
            { websiteSku: "GBCyl9RollMattGl", capColor: "Matte Gold", itemName: "9 ml Cylinder Roll-On Matte Gold" },
            { websiteSku: "GBCylAmb9RollMattGl", capColor: "Matte Gold", itemName: "9 ml Amber Cylinder Roll-On Matte Gold" },
        ];
        const ranked = prioritizeCapFinishMatches(rows, "9 ml cylinder roll-ons with matte gold caps");
        expect(ranked.map((r) => r.websiteSku)).toEqual([
            "GBCyl9RollMattGl",
            "GBCylAmb9RollMattGl",
            "GBCyl9RollShnGl",
            "GBCyl9RollBlkDot",
        ]);
    });

    it("leaves row order unchanged when no cap finish is requested", () => {
        const rows = [
            { websiteSku: "A", capColor: "Black", itemName: "9 ml Cylinder" },
            { websiteSku: "B", capColor: "Matte Gold", itemName: "9 ml Cylinder" },
        ];
        expect(prioritizeCapFinishMatches(rows, "9 ml cylinder roll-ons").map((r) => r.websiteSku)).toEqual(["A", "B"]);
    });
});
