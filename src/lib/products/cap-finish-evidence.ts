import { rectangleApplicatorGlass } from "./rectangle-applicator";
import { getFinishFromWebsiteSku } from "../paper-doll/tokens.generated";

// Exact legacy descriptions identify these short black/white vial caps;
// their imported capColor is incorrectly "Clear". See the saved 4 ml catalog
// evidence and component-matches.generated.json for the two 2 ml variants.
const VERIFIED_VIAL_CAPS: Readonly<Record<string, { glass: string; finish: string }>> = {
    GBVAmb2BlackCap: { glass: "amber", finish: "Black" },
    GBVAmb2WhtCap: { glass: "amber", finish: "White" },
    GBV1DrmBlackCapSht: { glass: "clear", finish: "Black" },
    GBV1DrmWhtCapSht: { glass: "clear", finish: "White" },
    GBVAmb1DrmBlackCapSht: { glass: "amber", finish: "Black" },
    GBVAmb1DrmWhtCapSht: { glass: "amber", finish: "White" },
    GBVBlu1DrmBlackCapSht: { glass: "blue", finish: "Black" },
    GBVBlu1DrmWhtCapSht: { glass: "blue", finish: "White" },
    GBVGr1DrmBlackCapSht: { glass: "green", finish: "Black" },
    GBVGr1DrmWhtCapSht: { glass: "green", finish: "White" },
    GBVGreen2o4BlackCapSht: { glass: "green", finish: "Black" },
    GBVGreen2o4WhtCapSht: { glass: "green", finish: "White" },
};

// The 2 ml clear vial is sold with the short ribbed 8-425 cap ("Vial design 2 ml clear glass vial with short
// black cap", legacy page; builder checklist 4c, 2026-10-01). Its imported capStyle says "Tall".
const VERIFIED_CAP_STYLES: Readonly<Record<string, string>> = {
    GBVialClr2mlBlackCap: "Short",
    GBVialClr2mlWhtCap: "Short",
};

type CapEvidence = { websiteSku?: string | null; color?: string | null; capColor?: string | null; capStyle?: string | null };

/** The cap length a verified SKU is really sold with, when the import says otherwise. */
function withVerifiedCapStyle<T extends CapEvidence>(variant: T): T {
    const style = VERIFIED_CAP_STYLES[variant.websiteSku ?? ""];
    return style && variant.capStyle?.trim().toLowerCase() === "tall" ? { ...variant, capStyle: style } : variant;
}

/** Some imports repeat the bottle's glass color in capColor. Only replace that
 * value when the exact website SKU supplies a known component finish. */
export function normalizeImportedCapColor<T extends CapEvidence>(imported: T): T {
    const variant = withVerifiedCapStyle(imported);
    const rectangleGlass = rectangleApplicatorGlass(variant.websiteSku);
    if (rectangleGlass) return { ...variant, capColor: rectangleGlass };
    const glass = variant.color?.trim().toLowerCase();
    const cap = variant.capColor?.trim().toLowerCase();
    const verified = VERIFIED_VIAL_CAPS[variant.websiteSku ?? ""];
    if (verified && (glass === verified.glass || (verified.glass === "blue" && glass === "cobalt blue"))
        && (cap === "clear" || cap === glass)) {
        return { ...variant, capColor: verified.finish };
    }
    if (!glass || glass !== cap) return variant;
    const finish = getFinishFromWebsiteSku(variant.websiteSku)?.label;
    return finish ? { ...variant, capColor: finish } : variant;
}
