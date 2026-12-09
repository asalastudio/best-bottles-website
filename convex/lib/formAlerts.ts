export type FormAlertType = "sample" | "quote" | "contact" | "newsletter";

export interface FormAlertLineItem {
    sku: string;
    websiteSku?: string;
    name: string;
    quantity: number;
    unitPrice?: number | null;
    notes?: string;
}

export interface FormAlertPayload {
    submissionId: string;
    formType: FormAlertType;
    email: string;
    name?: string;
    company?: string;
    phone?: string;
    message?: string;
    products?: string;
    quantities?: string;
    rfqLineItems?: FormAlertLineItem[];
    source?: string;
    submittedAt: number;
}

const TYPE_LABELS: Record<FormAlertType, string> = {
    contact: "Contact Inquiry",
    quote: "Quote Request (RFQ)",
    sample: "Sample Request",
    newsletter: "Newsletter Signup",
};

export function shouldSendFormAlert(formType: FormAlertType): boolean {
    return formType === "contact" || formType === "quote" || formType === "sample";
}

export function escapeHtml(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

export function parseAlertRecipients(raw: string | undefined, fallback = "sales@nematinternational.com"): string[] {
    const source = raw?.trim() || fallback;
    const list = source
        .split(",")
        .map((entry) => entry.trim())
        .filter(Boolean);
    return list.length > 0 ? list : [fallback];
}

export function buildFormAlertEmail(payload: FormAlertPayload): {
    subject: string;
    text: string;
    html: string;
} {
    const label = TYPE_LABELS[payload.formType] ?? payload.formType;
    const who = payload.company || payload.name || payload.email;
    const subject = `[Best Bottles] ${label} — ${who}`;

    const rows: Array<[string, string]> = [
        ["Type", label],
        ["Email", payload.email],
    ];
    if (payload.name) rows.push(["Name", payload.name]);
    if (payload.company) rows.push(["Company", payload.company]);
    if (payload.phone) rows.push(["Phone", payload.phone]);
    if (payload.products) rows.push(["Products", payload.products]);
    if (payload.quantities) rows.push(["Quantities", payload.quantities]);
    if (payload.source) rows.push(["Source", payload.source]);
    rows.push(["Submitted", new Date(payload.submittedAt).toISOString()]);
    rows.push(["Submission ID", payload.submissionId]);

    const textLines = rows.map(([k, v]) => `${k}: ${v}`);
    if (payload.message) {
        textLines.push("", "Message:", payload.message);
    }
    if (payload.rfqLineItems && payload.rfqLineItems.length > 0) {
        textLines.push("", "Requested Line Items:");
        for (const item of payload.rfqLineItems) {
            const skuLabel = item.websiteSku ? `${item.websiteSku} (${item.sku})` : item.sku;
            const priceLabel = typeof item.unitPrice === "number" ? ` @ $${item.unitPrice.toFixed(2)}` : "";
            const notesLabel = item.notes ? ` — ${item.notes}` : "";
            textLines.push(`- ${item.quantity}x ${item.name} [${skuLabel}]${priceLabel}${notesLabel}`);
        }
    }

    const htmlRows = rows
        .map(
            ([k, v]) =>
                `<tr><td style="padding:6px 12px 6px 0;font-weight:600;color:#1d1e20;vertical-align:top;">${escapeHtml(k)}</td><td style="padding:6px 0;color:#333;">${escapeHtml(v)}</td></tr>`,
        )
        .join("");

    const htmlMessage = payload.message
        ? `<h3 style="margin:18px 0 6px;font-size:14px;color:#1d1e20;">Message</h3><p style="margin:0;white-space:pre-wrap;color:#333;">${escapeHtml(payload.message)}</p>`
        : "";

    const htmlItems =
        payload.rfqLineItems && payload.rfqLineItems.length > 0
            ? `<h3 style="margin:18px 0 6px;font-size:14px;color:#1d1e20;">Requested Line Items</h3><ul style="margin:0;padding-left:18px;color:#333;">${payload.rfqLineItems
                  .map((item) => {
                      const skuLabel = item.websiteSku ? `${item.websiteSku} (${item.sku})` : item.sku;
                      const priceLabel = typeof item.unitPrice === "number" ? ` @ $${item.unitPrice.toFixed(2)}` : "";
                      const notesLabel = item.notes ? ` — ${item.notes}` : "";
                      return `<li>${escapeHtml(`${item.quantity}x ${item.name} [${skuLabel}]${priceLabel}${notesLabel}`)}</li>`;
                  })
                  .join("")}</ul>`
            : "";

    const html = `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;font-size:14px;line-height:1.5;color:#1d1e20;">
<h2 style="margin:0 0 12px;font-size:18px;">${escapeHtml(label)}</h2>
<table style="border-collapse:collapse;">${htmlRows}</table>
${htmlMessage}
${htmlItems}
</div>`;

    return {
        subject,
        text: textLines.join("\n"),
        html,
    };
}
