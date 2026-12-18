const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function formatCurrency(value: number | null | undefined) {
    return typeof value === "number" && Number.isFinite(value) ? usd.format(value) : "—";
}
