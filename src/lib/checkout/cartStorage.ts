import type { CartItem } from "@/components/CartProvider";
export const storageKey = "bb-grace-cart-v2";
export type Pending = { attempt: string; lines: { id: string; variantId: string; quantity: number }[] };
export type CartSnapshot = { version: 2; scope?: string; revision: string; items: CartItem[]; pending: Pending[] };
export function restoreCart(storage: Storage, key = storageKey): CartSnapshot {
    const saved = storage.getItem(key);
    const snapshot: CartSnapshot =
        saved === null
            ? {
                  version: 2,
                  revision: crypto.randomUUID(),
                  pending: [],
                  items: key === storageKey ? JSON.parse(storage.getItem("bb-grace-cart") ?? "[]") : [],
              }
            : JSON.parse(saved);
    if (
        snapshot.version !== 2 ||
        !snapshot.revision ||
        !Array.isArray(snapshot.pending) ||
        !Array.isArray(snapshot.items) ||
        !snapshot.items.every(
            (i) =>
                i &&
                typeof i.graceSku === "string" &&
                i.graceSku.trim() &&
                Number.isSafeInteger(i.quantity) &&
                i.quantity > 0,
        )
    )
        throw Error("Unrecognized saved cart");
    snapshot.scope = key;
    snapshot.items = snapshot.items.map((i) => ({ ...i, lineId: i.lineId || crypto.randomUUID() }));
    return snapshot;
}
export function persist(storage: Storage, cart: CartSnapshot, expected?: string) {
    const key = cart.scope ?? storageKey;
    const current = storage.getItem(key);
    if (current !== null && JSON.parse(current).revision !== (expected ?? cart.revision))
        throw Error("Your cart changed in another tab. Refresh before continuing.");
    const raw = JSON.stringify(cart);
    storage.setItem(key, raw);
    if (storage.getItem(key) !== raw) throw Error("Cannot safely store cart.");
}
export function applyReceipt(
    cart: CartSnapshot,
    attempt: string,
    receipt: { variantId: string; quantity: number }[],
): CartSnapshot {
    const pending = cart.pending.find((p) => p.attempt === attempt);
    if (
        !pending ||
        receipt.length !== pending.lines.length ||
        !pending.lines.every((l) => receipt.some((r) => r.variantId === l.variantId && r.quantity === l.quantity))
    )
        return cart;
    return {
        ...cart,
        revision: crypto.randomUUID(),
        pending: cart.pending.filter((p) => p !== pending),
        items: cart.items.flatMap((item) => {
            const line = pending.lines.find(
                (l) => l.id === item.lineId && l.variantId === item.shopifyVariantId?.split("/").pop(),
            );
            if (!line) return [item];
            return item.quantity > line.quantity ? [{ ...item, quantity: item.quantity - line.quantity }] : [];
        }),
    };
}
