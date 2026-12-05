import { describe, expect, it } from "vitest";
import { productCopyFor } from "@/lib/products/item-description/product-copy";

/**
 * Best Bottles' change list of 1 December 2026: every bottle description is A + B + C (the bottle, the general
 * use, then what else to know), with their own Care wording for spray, roll-on and pour bottles.
 */
const copy = (websiteSku: string) => {
    const found = productCopyFor({ websiteSku });
    if (!found) throw new Error(`no product copy for ${websiteSku}`);
    return found;
};
const bullet = (websiteSku: string, label: string) => copy(websiteSku).bullets.find(([key]) => key === label)?.[1] ?? null;

describe("product copy, Best Bottles change list of 2026-12-01", () => {
    it("describes a pour bottle as A + B + C, with no Fits line and the cap Care note", () => {
        const pour = copy("GBTulipAmb5GlMattSht");
        expect(pour.sentences).toEqual([
            "A small 5 ml amber glass Tulip bottle with a short matte gold cap.",
            "For use with perfume oils and essential oils.",
            "A pour bottle good for samples and promotional giveaways.",
            "The oil pours out from the open mouth of the bottle.",
            "The mouth is closed securely by the cap, which has a liner.",
        ]);
        expect(pour.bullets.map(([label]) => label)).toEqual(["Included", "Glass", "Good to know"]);
        expect(bullet("GBTulipAmb5GlMattSht", "Included")).toBe("Short matte gold lined cap");
        expect(bullet("GBTulipAmb5GlMattSht", "Glass")).toBe("Amber; filters the light that reaches the oil");
        expect(bullet("GBTulipAmb5GlMattSht", "Good to know")).toBe("The liner seals the neck when capped");
        expect(pour.care).toBe("The cap should be tightly closed to seal the mouth and prevent leakage.");
        expect(copy("GBCylBlu5SlMattSht").sentences[0]).toBe("A small, cylinder-shaped 5 ml cobalt blue glass bottle with a short matte silver cap.");
    });

    it("gives a roll-on its general use, the unattached line and the leakage Care note", () => {
        const roll = copy("GBCylBlu5MtlRollBlkDot");
        expect(roll.sentences).toEqual([
            "A small, cylinder-shaped 5 ml cobalt blue glass bottle with a steel roller ball and black dotted cap.",
            "For use with perfume or fragrance oil, essential oils, aromatic oils and aromatherapy.",
            "A roll-on bottle good for samples and promotional giveaways.",
            "The steel ball lays the oil on in a thin, even line.",
        ]);
        expect(bullet("GBCylBlu5MtlRollBlkDot", "Included")).toBe("Steel roller ball and black dotted cap, generally packed unattached to the bottle");
        // The neck only: a bottle sold as a set does not point to other caps or sprayers (Best Bottles, 2026-09-21).
        expect(bullet("GBCylBlu5MtlRollBlkDot", "Fits")).toBe("13-415 neck");
        expect(bullet("GBDiva30SpryShnSl", "Fits")).toBe("18-415 neck");
        // A part still says which bottles it fits.
        expect(bullet("CP13-415SpryBlkMt", "Fits")).toMatch(/^13-415 neck; /);
        expect(roll.care).toBe("The roll-on ball is not sufficient to prevent leakage. The cap should be tightened securely on the bottle to prevent leakage.");
    });

    it("warns a glass spray bottle about oils and about heat", () => {
        const spray = copy("GBCylSwrl9SpryMattSl");
        expect(spray.sentences.slice(0, 2)).toEqual([
            "A cylinder-shaped 9 ml swirl glass bottle with a matte silver fine-mist sprayer and plastic overcap.",
            "For use with eau de parfum, cologne and body mist.",
        ]);
        expect(spray.care).toBe(
            "Good for eau de parfums and colognes. Perfume oils, undiluted essential oils, or oils mixed with water will not spray out evenly and may clog the sprayer. "
            + "Keep out of sunlight or warm places when filled with ethanol (alcohol) based perfumes; for example, a filled bottle kept in a car exposed to sunlight. "
            + "The liquid can expand when warmed and break the bottle.",
        );
        // Aluminum does not break, and a sprayer sold as a part has no bottle: both carry the first part only.
        for (const sku of ["Alu100mlSprayBlack", "CP13-415SpryBlkMt"]) {
            expect(copy(sku).care).toMatch(/may clog the sprayer\.$/);
            expect(copy(sku).care).not.toContain("sunlight");
        }
    });

    it("keeps the hand-reviewed names while the structure changes", () => {
        expect(copy("GBTallRect10SpryBlkMatt").sentences[0]).toBe("A 10 ml clear glass Sleek bottle with a matte black fine-mist sprayer.");
        expect(copy("GBSpry3mlClBlk").sentences[0]).toBe("A small, cylinder-shaped 3.3 ml clear glass bottle with a black fine-mist sprayer.");
        expect(copy("GBSpry3mlClBlk").title).toBe("3.3 ml Clear Cylinder Fine-Mist Spray Bottle");
    });
});
