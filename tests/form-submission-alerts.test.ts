import { describe, expect, it } from "vitest";
import {
    buildFormAlertEmail,
    escapeHtml,
    parseAlertRecipients,
    shouldSendFormAlert,
} from "../convex/lib/formAlerts";

describe("form submission email alerts (Resend)", () => {
    it("alerts on contact, quote, and sample forms but skips newsletter signups", () => {
        expect(shouldSendFormAlert("contact")).toBe(true);
        expect(shouldSendFormAlert("quote")).toBe(true);
        expect(shouldSendFormAlert("sample")).toBe(true);
        expect(shouldSendFormAlert("newsletter")).toBe(false);
    });

    it("parses comma-separated recipients and falls back to sales@nematinternational.com", () => {
        expect(parseAlertRecipients(undefined)).toEqual(["sales@nematinternational.com"]);
        expect(parseAlertRecipients("   ")).toEqual(["sales@nematinternational.com"]);
        expect(parseAlertRecipients("a@example.com, b@example.com")).toEqual([
            "a@example.com",
            "b@example.com",
        ]);
    });

    it("builds escaped HTML and plain text with RFQ line items", () => {
        const email = buildFormAlertEmail({
            submissionId: "sub_123",
            formType: "quote",
            email: "buyer@brand.com",
            name: "Alex <Buyer>",
            company: "Atelier & Co",
            message: "Need <script>alert(1)</script> quote",
            rfqLineItems: [
                {
                    sku: "GB-CYL-CLR-9ML-SPR-MGLD",
                    websiteSku: "GBCyl9SpryGlMatt",
                    name: "9 ml Cylinder Spray",
                    quantity: 500,
                    unitPrice: 0.62,
                    notes: "Rush",
                },
            ],
            submittedAt: Date.UTC(2026, 11, 8, 12, 0, 0),
        });

        expect(email.subject).toBe("[Best Bottles] Quote Request (RFQ) — Atelier & Co");
        expect(email.text).toContain("500x 9 ml Cylinder Spray [GBCyl9SpryGlMatt (GB-CYL-CLR-9ML-SPR-MGLD)] @ $0.62 — Rush");
        expect(email.html).not.toContain("<script>");
        expect(email.html).toContain(escapeHtml("Need <script>alert(1)</script> quote"));
        expect(email.html).toContain("Atelier &amp; Co");
    });
});
