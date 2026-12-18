import { expect, it } from "vitest";
import { formatCurrency } from "@/lib/portal/currency";

it("shows the exact US dollar totals used by the checkout and draft editor", () => {
    expect(formatCurrency(62.4)).toBe("$62.40");
    expect(formatCurrency(57.4)).toBe("$57.40");
    expect(formatCurrency(0)).toBe("$0.00");
    expect(formatCurrency(null)).toBe("—");
});
