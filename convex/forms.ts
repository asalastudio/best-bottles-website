import { internalQuery, mutation } from "./_generated/server";
import { v } from "convex/values";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const MAX_SUBMISSIONS_PER_EMAIL_WINDOW = 3;

function trimOptional(value: string | undefined, max: number): string | undefined {
    if (value == null) return undefined;
    const trimmed = value.trim();
    return trimmed ? trimmed.slice(0, max) : undefined;
}

export const submit = mutation({
    args: {
        formType: v.union(
            v.literal("sample"),
            v.literal("quote"),
            v.literal("contact"),
            v.literal("newsletter")
        ),
        name: v.optional(v.string()),
        email: v.string(),
        company: v.optional(v.string()),
        phone: v.optional(v.string()),
        message: v.optional(v.string()),
        products: v.optional(v.string()),
        quantities: v.optional(v.string()),
        rfqLineItems: v.optional(v.array(v.object({
            sku: v.string(),
            websiteSku: v.optional(v.string()),
            variantId: v.optional(v.string()),
            productGroupSlug: v.optional(v.string()),
            name: v.string(),
            quantity: v.number(),
            unitPrice: v.optional(v.union(v.number(), v.null())),
            notes: v.optional(v.string()),
            family: v.optional(v.string()),
            capacity: v.optional(v.string()),
            color: v.optional(v.string()),
            applicator: v.optional(v.union(v.string(), v.null())),
            capColor: v.optional(v.union(v.string(), v.null())),
            neckThreadSize: v.optional(v.union(v.string(), v.null())),
        }))),
        source: v.optional(v.string()),
        honeypot: v.optional(v.string()),
    },
    handler: async (ctx, args) => {
        // Silent drop if a bot populates the hidden honeypot field.
        if (args.honeypot && args.honeypot.trim().length > 0) {
            return null;
        }

        const email = args.email.trim().toLowerCase().slice(0, 254);
        if (!EMAIL_RE.test(email)) {
            throw new Error("Please enter a valid email address.");
        }

        const now = Date.now();
        const recent = await ctx.db
            .query("formSubmissions")
            .withIndex("by_type", (q) => q.eq("formType", args.formType))
            .order("desc")
            .take(50);
        const sameEmailRecent = recent.filter(
            (row) => row.email.toLowerCase() === email && now - row.submittedAt < RATE_LIMIT_WINDOW_MS,
        );
        if (sameEmailRecent.length >= MAX_SUBMISSIONS_PER_EMAIL_WINDOW) {
            throw new Error("Too many submissions. Please wait a few minutes and try again.");
        }

        return await ctx.db.insert("formSubmissions", {
            formType: args.formType,
            email,
            name: trimOptional(args.name, 200),
            company: trimOptional(args.company, 200),
            phone: trimOptional(args.phone, 60),
            message: trimOptional(args.message, 5000),
            products: trimOptional(args.products, 5000),
            quantities: trimOptional(args.quantities, 2000),
            rfqLineItems: args.rfqLineItems?.slice(0, 100),
            source: trimOptional(args.source, 120),
            submittedAt: now,
        });
    },
});

// Internal-only: form submissions contain customer contact information and
// should never be readable from the public Convex client.
export const listByType = internalQuery({
    args: { formType: v.string() },
    handler: async (ctx, args) => {
        return await ctx.db
            .query("formSubmissions")
            .withIndex("by_type", (q) => q.eq("formType", args.formType as "sample" | "quote" | "contact" | "newsletter"))
            .order("desc")
            .take(50);
    },
});
