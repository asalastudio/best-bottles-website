import { isOneMlVialGroup, oneMlVialApplicator } from "./one-ml-vial-applicators";
import { rectangleApplicatorGlass, RECTANGLE_APPLICATOR_SLUG } from "./rectangle-applicator";
import { normalizeImportedCapColor } from "./cap-finish-evidence";
import { decoratedCapFinish } from "./decorated-cap-finish";
import { getFinishFromWebsiteSku } from "@/lib/paper-doll/tokens.generated";
import { displayApplicatorName } from "@/lib/catalogFilters";
import { inferGroupApplicatorTypes, inferVariantApplicator } from "./applicator-inference";

export type CustomerFacingNameConfidence = "high" | "medium" | "fallback";

export type CustomerFacingNameGroupInput = {
    slug?: string | null;
    neckThreadSize?: string | null;
    displayName?: string | null;
    /** Staff override from the Team Hub; replaces the generated base name. */
    customName?: string | null;
    family?: string | null;
    capacity?: string | null;
    capacityMl?: number | null;
    color?: string | null;
    category?: string | null;
    applicatorTypes?: string[] | null;
};

export type CustomerFacingNameVariantInput = {
    itemName?: string | null;
    graceSku?: string | null;
    websiteSku?: string | null;
    family?: string | null;
    capacity?: string | null;
    capacityMl?: number | null;
    color?: string | null;
    category?: string | null;
    applicator?: string | null;
    componentGroup?: string | null;
    capColor?: string | null;
    trimColor?: string | null;
    capStyle?: string | null;
    capHeight?: string | null;
    ballMaterial?: string | null;
};

export type CustomerFacingProductName = {
    displayName: string;
    shortName: string;
    variantLabel: string | null;
    seoName: string;
    altText: string;
    confidence: CustomerFacingNameConfidence;
    sourceReason: string;
};

type CustomerFacingNameArgs = {
    group?: CustomerFacingNameGroupInput | null;
    variant?: CustomerFacingNameVariantInput | null;
    fallbackName?: string | null;
};

const GENERIC_FINISHES = new Set([
    "",
    "clear",
    "standard",
    "default",
    "none",
    "n/a",
    "spray",
    "sprayer",
    "perfume spray",
    "fine mist sprayer",
    "lotion pump",
    "dropper",
    "reducer",
    "roll-on",
    "roller",
    "cap",
    "cap/closure",
]);

const GRACE_SKU_FINISHES: Record<string, string> = {
    SBLK: "Shiny Black",
    MBLK: "Matte Black",
    BLK: "Black",
    SSLV: "Shiny Silver",
    MSLV: "Matte Silver",
    SLV: "Silver",
    SGLD: "Shiny Gold",
    MGLD: "Matte Gold",
    GLD: "Gold",
    CPR: "Copper",
    SCPR: "Copper",
    MCPR: "Matte Copper",
    WHT: "White",
    PNK: "Pink",
    PKDT: "Pink",
    RED: "Red",
    GRN: "Green",
    BLU: "Blue",
    TRQ: "Turquoise",
    LVN: "Lavender",
};

const WEBSITE_SKU_FINISH_PATTERNS: Array<[RegExp, string]> = [
    [/ShnBlk/i, "Shiny Black"],
    [/MtBlk/i, "Matte Black"],
    [/Blk/i, "Black"],
    [/ShnSl|ShnSlv|SSlv/i, "Shiny Silver"],
    [/MtSl|MtSlv|MSlv/i, "Matte Silver"],
    [/ShnGl|SGl?d/i, "Shiny Gold"],
    [/MtGl|MGl?d/i, "Matte Gold"],
    [/BrwnLthr/i, "Brown Leather"],
    [/LBrwnLthr/i, "Light Brown Leather"],
    [/PnkLthr/i, "Pink Leather"],
    [/BlkLthr/i, "Black Leather"],
    [/IvyLthr/i, "Ivory Leather"],
    [/Lvn/i, "Lavender"],
    [/Wht/i, "White"],
    [/Red/i, "Red"],
    [/Trq/i, "Turquoise"],
    [/Cu|Cpr/i, "Copper"],
    [/Gl|Gld/i, "Gold"],
    [/Sl|Slv/i, "Silver"],
];

/** "Lotion Bottle Bottle with Cap" → "Lotion Bottle with Cap". Nine stored group names (and their Shopify titles)
 * carried the doubled word (2026-11-07); every name this module returns passes through here so one never renders. */
export function collapseRepeatedWords(value: string): string {
    return value.replace(/\b(\w+)(?:\s+\1\b)+/gi, "$1").replace(/\s+/g, " ").trim();
}

function clean(value: string | null | undefined): string | null {
    if (typeof value !== "string") return null;
    const trimmed = value.replace(/\s+/g, " ").trim();
    return trimmed.length ? trimmed : null;
}

function key(value: string | null | undefined): string {
    return clean(value)?.toLowerCase() ?? "";
}

function titleCase(value: string): string {
    return value
        .toLowerCase()
        .replace(/\b([a-z])/g, (char) => char.toUpperCase())
        .replace(/\bMl\b/g, "ml");
}

function cleanCapacity(group?: CustomerFacingNameGroupInput | null, variant?: CustomerFacingNameVariantInput | null): string | null {
    // This legacy family says "3 ml" in text but is the catalogued 3.3 ml bottle.
    if (group?.slug === "cylinder-3.3ml-clear-12mm-finemist"
        || ["GBSpry3mlClBlk", "GBSpry3mlClWht"].includes(variant?.websiteSku ?? "")) return "3.3 ml";
    const capacity = clean(variant?.capacity) ?? clean(group?.capacity);
    if (capacity) {
        const ml = capacity.match(/(\d+(?:\.\d+)?)\s*ml/i);
        if (ml) return `${Number(ml[1]).toLocaleString("en-US", { maximumFractionDigits: 2 })} ml`;
        return capacity;
    }
    const capacityMl = variant?.capacityMl ?? group?.capacityMl;
    if (typeof capacityMl === "number" && Number.isFinite(capacityMl) && capacityMl > 0) {
        return `${capacityMl.toLocaleString("en-US", { maximumFractionDigits: 2 })} ml`;
    }
    return null;
}

function cleanColor(group?: CustomerFacingNameGroupInput | null, variant?: CustomerFacingNameVariantInput | null): string | null {
    return clean(variant?.color) ?? clean(group?.color);
}

function isTallSleek(group?: CustomerFacingNameGroupInput | null, variant?: CustomerFacingNameVariantInput | null): boolean {
    return /^tall-rectangle-10ml-clear-13-415(?:-|$)/.test(group?.slug ?? "")
        || /^GBTallRect10/i.test(variant?.websiteSku ?? "");
}

function isPillar(group?: CustomerFacingNameGroupInput | null, variant?: CustomerFacingNameVariantInput | null): boolean {
    return /^pillar-9ml-clear-/.test(group?.slug ?? "") || /^GBPillar9/i.test(variant?.websiteSku ?? "");
}

function cleanFamily(group?: CustomerFacingNameGroupInput | null, variant?: CustomerFacingNameVariantInput | null): string | null {
    if (isPillar(group, variant)) return "Pillar";
    if (isTallSleek(group, variant)) return "Sleek";
    if (/^tulip-(?:5|6)ml-/.test(group?.slug ?? "") || /^GBTulip(?:Amb5|6)/.test(variant?.websiteSku ?? "")) return "Tulip";
    const family = clean(variant?.family) ?? clean(group?.family);
    return key(family) === "cylinder" && isTallNineMlCylinder(group, variant) ? "Tall Cylinder" : family;
}

function isTallNineMlCylinder(group?: CustomerFacingNameGroupInput | null, variant?: CustomerFacingNameVariantInput | null): boolean {
    return /^GBTallCyl(?:Frst)?9(?=[A-Za-z]|$)/i.test(variant?.websiteSku ?? "")
        || /^cylinder-9ml-(?:clear|frosted)-13-415(?:-|$)/.test(group?.slug ?? "")
        || (key(group?.family) === "cylinder" && cleanCapacity(group, variant) === "9 ml" && group?.neckThreadSize === "13-415");
}

function productEvidence(variant?: CustomerFacingNameVariantInput | null, group?: CustomerFacingNameGroupInput | null): string {
    // A null stored applicator is filled from code evidence (see applicator-inference.ts), so the 30 ml Cylinder
    // sprays read "Perfume Spray Bottle" and not the "Bottle with Cap" the empty field produced.
    return [
        inferVariantApplicator(variant),
        variant?.componentGroup,
        variant?.itemName,
        variant?.graceSku,
        variant?.websiteSku,
        ...inferGroupApplicatorTypes(group),
        group?.displayName,
        group?.category,
    ].filter(Boolean).join(" ").toLowerCase();
}

function productTypeFromEvidence(evidence: string): { label: string; source: string } | null {
    // Only bulb sprayer evidence names a bulb sprayer: a rubber-bulb dropper ("…WhiteBulb") and the heart bottle
    // with a tassel are not one, and a tassel alone does not make one.
    const bulbSprayer = /\b(asp|ast)\b/i.test(evidence) || /ansp|vintage|antique|bulb spray/.test(evidence);
    if (bulbSprayer && (/\b(ast|tassel)\b/i.test(evidence) || /ansptsl|tassel/.test(evidence))) {
        return { label: "Vintage-Style Bulb Sprayer Bottle with Tassel", source: "tassel sprayer evidence" };
    }
    if (bulbSprayer) {
        return { label: "Vintage-Style Bulb Sprayer Bottle", source: "vintage-style bulb sprayer evidence" };
    }
    if (/\b(spr)\b/i.test(evidence) || /spry|perfume spray|spray pump|fine mist|sprayer/.test(evidence)) {
        return { label: "Perfume Spray Bottle", source: "spray evidence" };
    }
    if (/\b(rdc)\b/i.test(evidence) || /rdcr|reducer/.test(evidence)) {
        return { label: "Reducer Bottle", source: "reducer evidence" };
    }
    if (/\b(drp)\b/i.test(evidence) || /drp|dropper/.test(evidence)) {
        return { label: "Dropper Bottle", source: "dropper evidence" };
    }
    if (/\b(lpm)\b/i.test(evidence) || /ltn|lotion pump/.test(evidence)) {
        return { label: "Lotion Pump Bottle", source: "lotion pump evidence" };
    }
    if (/\b(rol|mrl|rbl)\b/i.test(evidence) || /roll|roll[- ]?on|roller/.test(evidence)) {
        return { label: "Roll-On Bottle", source: "roll-on evidence" };
    }
    if (/\b(atm)\b/i.test(evidence) || /atomizer/.test(evidence)) {
        return { label: "Atomizer Bottle", source: "atomizer evidence" };
    }
    return null;
}

function finishFromGraceSku(sku: string | null | undefined): string | null {
    const tokens = clean(sku)?.split(/[-_\s]+/).map((token) => token.toUpperCase()) ?? [];
    for (let i = tokens.length - 1; i >= 0; i -= 1) {
        const finish = GRACE_SKU_FINISHES[tokens[i]];
        if (finish) return finish;
    }
    return null;
}

function finishFromWebsiteSku(sku: string | null | undefined): string | null {
    const value = clean(sku);
    if (!value) return null;
    const canonical = getFinishFromWebsiteSku(value);
    if (canonical) return canonical.swatchName;
    for (const [pattern, finish] of WEBSITE_SKU_FINISH_PATTERNS) {
        if (pattern.test(value)) return finish;
    }
    return null;
}

function finishFromName(value: string | null | undefined): string | null {
    const name = key(value);
    if (!name) return null;
    const finishes = [
        "light brown leather",
        "brown leather",
        "black leather",
        "pink leather",
        "ivory leather",
        "matte copper",
        "shiny black",
        "matte black",
        "shiny gold",
        "matte gold",
        "shiny silver",
        "matte silver",
        "rose gold",
        "lavender",
        "copper",
        "black",
        "white",
        "gold",
        "silver",
        "pink",
        "red",
        "green",
        "blue",
        "turquoise",
    ];
    const found = finishes.find((finish) => name.includes(finish));
    return found ? titleCase(found) : null;
}

function usableFinish(value: string | null | undefined): string | null {
    const finish = clean(value);
    if (!finish || GENERIC_FINISHES.has(finish.toLowerCase())) return null;
    return finish;
}

function resolveFinish(variant?: CustomerFacingNameVariantInput | null): string | null {
    if (!variant) return null;
    return (
        decoratedCapFinish(variant) ??
        usableFinish(normalizeImportedCapColor(variant).capColor) ??
        usableFinish(variant.trimColor) ??
        finishFromGraceSku(variant.graceSku) ??
        finishFromWebsiteSku(variant.websiteSku) ??
        finishFromName(variant.itemName) ??
        usableFinish(variant.capStyle)
    );
}

function finishSuffix(productType: string, finish: string | null, variant?: CustomerFacingNameVariantInput | null): string | null {
    if (!finish) return null;
    const finishKey = key(finish);

    if (productType === "Reducer Bottle") {
        const capHeight = clean(variant?.capHeight);
        const leather = finishKey.includes("leather") ? finish : `${finish}${key(variant?.capStyle).includes("leather") ? " Leather" : ""}`;
        return `${leather}${capHeight && !key(leather).includes(key(capHeight)) ? ` ${capHeight}` : ""} Cap`;
    }

    if (productType === "Dropper Bottle") {
        return `${finish} Collar`;
    }

    if (productType === "Roll-On Bottle") {
        return `${finish} Cap`;
    }

    return finish;
}

function composeBaseName(group?: CustomerFacingNameGroupInput | null, variant?: CustomerFacingNameVariantInput | null): string | null {
    const capacity = cleanCapacity(group, variant);
    const color = cleanColor(group, variant);
    const family = cleanFamily(group, variant);
    const parts = [capacity, color, family].filter(Boolean);
    return parts.length ? parts.join(" ") : null;
}

function buildFallback(args: CustomerFacingNameArgs): CustomerFacingProductName {
    let fallback = clean(args.fallbackName) ?? clean(args.variant?.itemName) ?? clean(args.group?.displayName) ?? "Best Bottles Product";
    if (isPillar(args.group, args.variant)) fallback = fallback.replace(/\b(?:Tall Cylinder|Cylinder)\b/i, "Pillar");
    if (!isPillar(args.group, args.variant) && isTallNineMlCylinder(args.group, args.variant) && !/\btall cylinder\b/i.test(fallback)) {
        fallback = fallback.replace(/\bCylinder\b/i, "Tall Cylinder");
    }
    if (isTallSleek(args.group, args.variant)) {
        fallback = fallback.replace(/\b(?:Tall )?Rectangle\b/i, "Sleek");
    }
    fallback = collapseRepeatedWords(displayApplicatorName(fallback));
    return {
        displayName: fallback,
        shortName: fallback,
        variantLabel: null,
        seoName: fallback,
        altText: fallback,
        confidence: "fallback",
        sourceReason: "legacy fallback",
    };
}

function isComponent(args: CustomerFacingNameArgs): boolean {
    return key(args.variant?.category ?? args.group?.category) === "component";
}

/**
 * A part sold on its own (a bulb sprayer, dropper, pump or cap) is named as its page is ("Vintage Bulb Sprayer
 * with Tassel — Thread 18-415"), with the SKU's finish: composed like a bottle it read "0 ml Sprayer Vintage-Style
 * Bulb Sprayer Bottle", a capacity, glass and bottle it does not have.
 */
function componentName(args: CustomerFacingNameArgs): CustomerFacingProductName {
    const base = clean(args.group?.displayName) ?? clean(args.fallbackName) ?? clean(args.variant?.itemName) ?? "Best Bottles Component";
    const finish = resolveFinish(args.variant);
    const displayName = collapseRepeatedWords(displayApplicatorName(`${base}${finish && !key(base).includes(key(finish)) ? ` - ${finish}` : ""}`));
    return {
        displayName,
        shortName: displayName,
        variantLabel: finish,
        seoName: displayName,
        altText: displayName,
        confidence: clean(args.group?.displayName) ? "high" : "fallback",
        sourceReason: "component page name",
    };
}

export function getCustomerFacingProductName(args: CustomerFacingNameArgs): CustomerFacingProductName {
    // A name staff typed on purpose wins over the generated one, as written. The SKU's finish is still
    // appended ("… - Shiny Gold"), so the variants of one product stay told apart the way they are now.
    const custom = clean(args.group?.customName);
    if (!custom && (rectangleApplicatorGlass(args.variant?.websiteSku) || args.group?.slug === RECTANGLE_APPLICATOR_SLUG)) {
        const displayName = "9 ml Rectangle Applicator Bottle";
        const glass = rectangleApplicatorGlass(args.variant?.websiteSku);
        return { displayName, shortName: displayName, variantLabel: glass, seoName: displayName,
            altText: glass ? displayName + ", " + glass.toLowerCase() + " glass with matching stopper" : displayName,
            confidence: "high", sourceReason: "exact Rectangle glass-stopper source identities" };
    }
    if (!custom && (isOneMlVialGroup(args.group?.slug) || oneMlVialApplicator(args.variant?.websiteSku))) {
        const isAmber = args.group?.slug?.toLowerCase().includes("amber")
            || args.variant?.websiteSku?.toLowerCase().includes("amb")
            || key(args.group?.color) === "amber";
        const base = `1 ml ${isAmber ? "Amber" : "Clear"} Vial Bottle with Plug`;
        const plugColor = oneMlVialApplicator(args.variant?.websiteSku)?.color ?? null;
        const displayName = plugColor ? `${base} - ${plugColor}` : base;
        return {
            displayName,
            shortName: displayName,
            variantLabel: plugColor,
            seoName: displayName,
            altText: plugColor ? `${base}, ${plugColor.toLowerCase()} plug` : base,
            confidence: "high",
            sourceReason: "1 ml plug vial identity",
        };
    }
    if (!custom && (args.group?.slug === "gift-box-0ml-clear" || args.variant?.graceSku === "PKG-BOX-WHT-WINDOW-SM")) {
        const displayName = "Plain White Folding Carton Box with Window";
        return {
            displayName,
            shortName: displayName,
            variantLabel: "White",
            seoName: displayName,
            altText: displayName,
            confidence: "high",
            sourceReason: "packaging gift box identity",
        };
    }
    if (!custom && (args.group?.slug === "unknown-0ml-clear" || args.variant?.graceSku === "PKG-BOX-BRN-4X4X4")) {
        const displayName = "Corrugated Shipping Box 4 × 4 × 4";
        return {
            displayName,
            shortName: displayName,
            variantLabel: "Brown Kraft",
            seoName: displayName,
            altText: displayName,
            confidence: "high",
            sourceReason: "packaging corrugated box identity",
        };
    }
    if (!custom && isComponent(args)) return componentName(args);
    const baseName = custom ?? composeBaseName(args.group, args.variant);
    if (!baseName) return buildFallback(args);

    const evidence = productEvidence(args.variant, args.group);
    const resolvedType = productTypeFromEvidence(evidence);
    const productType = resolvedType?.label ?? "Bottle";
    const finish = finishSuffix(productType, resolveFinish(args.variant), args.variant);
    const displayName = custom
        ? `${custom}${finish ? ` - ${finish}` : ""}`
        // "10 ml Atomizer" + "Atomizer Bottle" must not read "Atomizer Atomizer Bottle".
        : collapseRepeatedWords(displayApplicatorName(collapseRepeatedWords(`${baseName} ${productType}${finish ? ` - ${finish}` : ""}`)));
    const variantLabel = finish ?? (resolvedType ? productType : null);
    const confidence: CustomerFacingNameConfidence = custom || (args.variant && resolvedType) ? "high" : resolvedType ? "medium" : "fallback";

    if (confidence === "fallback" && clean(args.fallbackName)) {
        return buildFallback(args);
    }

    return {
        displayName,
        shortName: displayName,
        variantLabel,
        seoName: displayName,
        altText: displayName,
        confidence,
        sourceReason: custom ? "staff custom name" : resolvedType?.source ?? "base bottle fields",
    };
}
