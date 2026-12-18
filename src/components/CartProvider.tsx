"use client";

import {
    createContext,
    useContext,
    useState,
    useRef,
    useCallback,
    useEffect,
    useSyncExternalStore,
    type ReactNode,
} from "react";
import { analytics } from "@/lib/analytics";
import { resolveChargedUnitPrice } from "@/lib/volumePricing";
import { isCheckoutReady, redirectToCheckout, ORDER_MINIMUM } from "@/lib/checkout";
import { restoreCart, persist, applyReceipt, storageKey, type CartSnapshot } from "@/lib/checkout/cartStorage";
import type { reviewLines, RequestLine } from "@/lib/checkout/review";
type Review = {
    payload: { revision: string; items: RequestLine[] };
    review: Awaited<ReturnType<typeof reviewLines>>;
    token: string;
    expires: number;
    attempt: string;
    wholesale: boolean;
};
const endpoint = "/api/shopify/resolve-variants";
async function send(payload: unknown) {
    const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
    const result = await res.json();
    if (!res.ok || result.error) throw Object.assign(Error(result.error || "Unable to verify checkout."),{status:res.status});
    return result;
}
// ─── Types ────────────────────────────────────────────────────────────────────

export interface CartItem {
    lineId?: string;
    pairedSkus?: string[];
    graceSku: string;
    itemName: string;
    quantity: number;
    unitPrice: number | null;
    checkoutEligible?: boolean;
    shopifyVariantId?: string | null;
    /** False when Shopify will refuse the sale (DRAFT/unpublished product). */
    shopifySellable?: boolean | null;
    /** Catalog stock label. Sold-out lines stay in the cart as quote-only. */
    stockStatus?: string | null;
    websiteSku?: string | null;
    variantId?: string | null;
    productGroupSlug?: string | null;
    family?: string;
    capacity?: string;
    color?: string;
    applicator?: string | null;
    capColor?: string | null;
    category?: string | null;
    neckThreadSize?: string | null;
    imageUrl?: string | null;
    compatibleCount?: number;
    webPrice1pc?: number | null;
    webPrice10pc?: number | null;
    webPrice12pc?: number | null;
    /** real 5-step ladder (site-truth); drives the cart's tier nudge */
    priceTiers?: Array<{ minQty: number; unitPrice: number }> | null;
}

/**
 * Cart unit price. Delegates to the volume-pricing policy so the cart
 * subtotal always equals what Shopify will actually charge — see
 * `src/lib/volumePricing.ts` for why tiers are display-only by default.
 */
export function resolveUnitPrice(
    quantity: number,
    prices: {
        webPrice1pc?: number | null;
        webPrice10pc?: number | null;
        webPrice12pc?: number | null;
        priceTiers?: Array<{ minQty: number; unitPrice: number }> | null;
    },
): number | null {
    return resolveChargedUnitPrice(quantity, prices);
}

interface CartContextValue {
    items: CartItem[];
    itemCount: number;
    /** False until client has read localStorage — use to avoid SSR/client cart count mismatches (hydration). */
    isCartHydrated: boolean;
    addItems: (newItems: CartItem[]) => void;
    removeItem: (graceSku: string) => void;
    updateQuantity: (graceSku: string, quantity: number) => void;
    clearCart: () => void;
    checkout: () => Promise<void>;
    isCheckingOut: boolean;
    checkoutError: string;
}

const CartContext = createContext<CartContextValue | null>(null);

const subscribeToHydration = () => () => {};
const clientHydrationSnapshot = () => true;
const serverHydrationSnapshot = () => false;
const emptyCart: CartItem[] = [];

export function useCart(): CartContextValue {
    const ctx = useContext(CartContext);
    // A streamed route may hydrate after the provider has restored storage.
    // Give each consumer the same empty snapshot as its server render first.
    const consumerHydrated = useSyncExternalStore(
        subscribeToHydration,
        clientHydrationSnapshot,
        serverHydrationSnapshot,
    );
    if (!ctx) {
        throw new Error("useCart must be used within CartProvider");
    }
    return consumerHydrated ? ctx : { ...ctx, items: emptyCart, itemCount: 0, isCartHydrated: false };
}

export function CartProvider({ children, scope = storageKey }: { children: ReactNode; scope?: string }) {
    const [items, setItems] = useState<CartItem[]>([]);
    const [isCheckingOut, setIsCheckingOut] = useState(false);
    const [checkoutError, setCheckoutError] = useState("");
    const [hydrated, setHydrated] = useState(false);

    const snapshot = useRef<CartSnapshot | null>(null);
    const busy = useRef(false);
    const dialog = useRef<HTMLDialogElement>(null);
    const [review, setReview] = useState<Review | null>(null);
    const [selection, setSelection] = useState<string[]>([]);
    const total =
        review?.review.reduce((sum, r) => sum + (selection.includes(r.variantId) ? r.cents * r.quantity : 0), 0) ?? 0;
    useEffect(() => {
        let disposed = false;
        function restore() {
            try {
                const cart = restoreCart(localStorage, scope);
                persist(localStorage, cart);
                snapshot.current = cart;
                setItems(cart.items);
                setHydrated(true);
                for (const p of cart.pending) {
                    void fetch(endpoint + "?attempt=" + encodeURIComponent(p.attempt), { cache: "no-store" })
                        .then(async (r) => {
                            if (!r.ok) return;
                            const { lines } = await r.json();
                            const latest = snapshot.current;
                            if (!lines || !latest || disposed) return;
                            const next = applyReceipt(latest, p.attempt, lines);
                            if (next === latest) return;
                            persist(localStorage, next, latest.revision);
                            snapshot.current = next;
                            setItems(next.items);
                            dialog.current?.close();
                        })
                        .catch(() => setCheckoutError("Order confirmation pending. Your cart is saved."));
                }
            } catch {
                setCheckoutError(
                    "Could not read or save this cart. Your original data is preserved. Check browser storage before checkout.",
                );
                setHydrated(true);
            }
        }
        restore();
        const sync = (e: StorageEvent) => {
            if (e.key === scope) {
                dialog.current?.close();
                restore();
            }
        };
        const resume = (e: PageTransitionEvent) => {
            if (e.persisted) {
                dialog.current?.close();
                restore();
            }
        };
        window.addEventListener("storage", sync);
        window.addEventListener("pageshow", resume);
        return () => {
            disposed = true;
            window.removeEventListener("storage", sync);
            window.removeEventListener("pageshow", resume);
        };
    }, [scope]);
    useEffect(() => {
        const prev = snapshot.current;
        if (!hydrated || !prev || prev.items === items) return;
        const next = { ...prev, items, revision: crypto.randomUUID() };
        try {
            persist(localStorage, next, prev.revision);
            snapshot.current = next;
            dialog.current?.close();
        } catch {
            setCheckoutError("Cart changes could not be saved. Check other tabs and browser storage before checkout.");
        }
    }, [items, hydrated]);
    const itemCount = items.reduce((sum, i) => sum + i.quantity, 0);

    const addItems = useCallback((newItems: CartItem[]) => {
        setItems((prev) => {
            const updated = prev.map((item) => ({ ...item }));
            for (const incoming of newItems) {
                const item = {
                    ...incoming,
                    pairedSkus: Array.from(
                        new Set([
                            ...(incoming.pairedSkus ?? []),
                            ...newItems.filter((other) => other !== incoming).map((other) => other.graceSku),
                        ]),
                    ),
                };
                const existing = updated.find((i) => i.graceSku === item.graceSku);
                if (existing) {
                    const combinedQty = existing.quantity + item.quantity;
                    const webPrice1pc = item.webPrice1pc ?? existing.webPrice1pc ?? existing.unitPrice;
                    const webPrice10pc = item.webPrice10pc ?? existing.webPrice10pc ?? null;
                    const webPrice12pc = item.webPrice12pc ?? existing.webPrice12pc ?? null;
                    const priceTiers = item.priceTiers ?? existing.priceTiers ?? null;
                    const shopifyVariantId = item.shopifyVariantId ?? existing.shopifyVariantId ?? null;
                    const websiteSku = item.websiteSku ?? existing.websiteSku ?? null;
                    // A synced `false` is authoritative — a DRAFT Shopify
                    // product 410s at checkout regardless of variant ID.
                    const shopifySellable = item.shopifySellable ?? existing.shopifySellable ?? undefined;
                    const stockStatus = item.stockStatus ?? existing.stockStatus ?? undefined;
                    // Explicit false (sold-out / quote-only) wins over a stored
                    // variant ID so the drawer minimum matches the resolver.
                    const checkoutEligible =
                        shopifySellable === false || item.checkoutEligible === false
                            ? false
                            : Boolean(shopifyVariantId) ||
                              item.checkoutEligible === true ||
                              existing.checkoutEligible === true;

                    const activePrice = resolveUnitPrice(combinedQty, {
                        webPrice1pc,
                        webPrice10pc,
                        webPrice12pc,
                        priceTiers,
                    });

                    Object.assign(existing, {
                        ...existing,
                        ...item,
                        pairedSkus: Array.from(new Set([...(existing.pairedSkus ?? []), ...item.pairedSkus])),
                        quantity: combinedQty,
                        unitPrice: activePrice,
                        checkoutEligible,
                        shopifySellable,
                        stockStatus,
                        shopifyVariantId,
                        websiteSku,
                        webPrice1pc,
                        webPrice10pc,
                        webPrice12pc,
                        priceTiers,
                    });
                } else {
                    const shopifyVariantId = item.shopifyVariantId ?? null;
                    const checkoutEligible =
                        item.shopifySellable === false || item.checkoutEligible === false
                            ? false
                            : Boolean(shopifyVariantId) || item.checkoutEligible === true;
                    const activePrice = resolveUnitPrice(item.quantity, {
                        webPrice1pc: item.webPrice1pc ?? item.unitPrice,
                        webPrice10pc: item.webPrice10pc ?? null,
                        webPrice12pc: item.webPrice12pc ?? null,
                        priceTiers: item.priceTiers ?? null,
                    });
                    updated.push({
                        lineId: crypto.randomUUID(),
                        ...item,
                        checkoutEligible,
                        shopifyVariantId,
                        unitPrice: activePrice,
                    });
                }
            }
            return updated;
        });
    }, []);

    const removeItem = useCallback((graceSku: string) => {
        setItems((prev) => {
            const removed = prev.find((i) => i.graceSku === graceSku);
            if (removed) analytics.cartItemRemoved({ sku: removed.graceSku, name: removed.itemName });
            return prev.filter((i) => i.graceSku !== graceSku);
        });
    }, []);

    const updateQuantity = useCallback((graceSku: string, quantity: number) => {
        if (quantity <= 0) {
            setItems((prev) => prev.filter((i) => i.graceSku !== graceSku));
        } else {
            setItems((prev) =>
                prev.map((i) => {
                    if (i.graceSku === graceSku) {
                        const activePrice = resolveUnitPrice(quantity, {
                            webPrice1pc: i.webPrice1pc ?? i.unitPrice,
                            webPrice10pc: i.webPrice10pc ?? null,
                            webPrice12pc: i.webPrice12pc ?? null,
                            priceTiers: i.priceTiers ?? null,
                        });
                        return { ...i, quantity, unitPrice: activePrice };
                    }
                    return i;
                }),
            );
        }
    }, []);

    const clearCart = useCallback(() => {
        setItems([]);
    }, []);

    const checkout = useCallback(async () => {
        if (!items.length || busy.current) return;
        busy.current = true;
        setIsCheckingOut(true);
        setCheckoutError("");
        try {
            const cart = snapshot.current;
            if (!cart || cart.items !== items) throw Error("Your saved cart needs attention. Refresh before checkout.");
            persist(localStorage, cart);
            const payload = {
                revision: cart.revision,
                items: items.map((i) => ({
                    sku: i.graceSku,
                    websiteSku: i.websiteSku,
                    shopifyVariantId: i.shopifyVariantId ?? "",
                    quantity: i.quantity,
                    pairedSkus: i.pairedSkus,
                })),
            };
            analytics.checkoutStarted({
                itemCount: items.length,
                cartTotal: items.reduce((sum, i) => sum + (i.unitPrice ?? 0) * i.quantity, 0),
                skus: items.map((i) => i.graceSku).join(", "),
            });
            const response: Review = await send(payload);
            if (snapshot.current !== cart) throw Error("Cart changed. Review again.");
            setSelection(
                response.review.every(
                    (r, i) =>
                        !r.reason &&
                        isCheckoutReady(items[i]) &&
                        r.cents === Math.round(Number(items[i].unitPrice) * 100),
                )
                    ? response.review.map((r) => r.variantId)
                    : [],
            );
            setReview({ ...response, payload });
            dialog.current?.showModal();
            requestAnimationFrame(()=>dialog.current?.querySelector<HTMLElement>("button:not([disabled])")?.focus());
        } catch (e) {
            setCheckoutError(e instanceof Error ? e.message : "Could not verify cart.");
        } finally {
            busy.current = false;
            setIsCheckingOut(false);
        }
    }, [items]);

    async function commit(selected: string[]) {
        const cart = snapshot.current;
        if (!review || !cart || busy.current || cart.revision !== review.payload.revision) return;
        busy.current = true;
        setIsCheckingOut(true);
        try {
            if (total < ORDER_MINIMUM * 100) throw Error("Select at least $50 of merchandise.");
            const chosen = items.filter((_, index) => selected.includes(review.review[index].variantId));
            if (chosen.some((i) => i.pairedSkus?.some((s) => !chosen.some((j) => j.graceSku === s))))
                throw Error("Select all parts of a build together or save them for later.");
            const lines = items.flatMap((item, index) =>
                selected.includes(review.review[index].variantId)
                    ? [{ id: item.lineId!, quantity: item.quantity, variantId: review.review[index].variantId }]
                    : [],
            );
            const pending = { attempt: review.attempt, lines };
            const existing = cart.pending.find((x) => x.attempt === pending.attempt);
            if (existing && JSON.stringify(existing.lines) !== JSON.stringify(lines))
                throw Error("Resume the previous selection before changing checkout.");
            if (!existing) cart.pending.push(pending);
            persist(localStorage, cart);
            const result = await send({ ...review.payload, token: review.token, expires: review.expires, selected });
            if (!result.checkoutUrl || result.attempt !== pending.attempt)
                throw Error("Checkout is pending verification.");
            analytics.checkoutRedirected({
                itemCount: lines.length,
                cartTotal:
                    review.review
                        .filter((r) => selected.includes(r.variantId))
                        .reduce((s, r) => s + r.cents * r.quantity, 0) / 100,
                skus: lines.map((l) => l.variantId).join(", "),
                matchedItemCount: lines.length,
                unmatchedCount: 0,
                checkoutProvider: "shopify",
                checkoutHost: new URL(result.checkoutUrl).host,
            });
            redirectToCheckout({
                checkoutUrl: result.checkoutUrl,
                navigationTarget: window,
                onNavigationConfirmed: () => dialog.current?.close(),
            });
        } catch (e) {
            // A preflight rejection did not reserve an attempt. Let the buyer revise their selection.
            if(e instanceof Error && "status" in e && e.status===422 && snapshot.current===cart){
                cart.pending=cart.pending.filter(entry=>entry.attempt!==review.attempt);
                try{persist(localStorage,cart)}catch{setCheckoutError("Refresh to recover your saved cart.");return}
            }
            setCheckoutError(e instanceof Error ? e.message : "Checkout unavailable. Your cart is saved.");
        } finally {
            busy.current = false;
            setIsCheckingOut(false);
        }
    }
    return (
        <CartContext.Provider
            value={{
                items,
                itemCount,
                isCartHydrated: hydrated,
                addItems,
                removeItem,
                updateQuantity,
                clearCart,
                checkout,
                isCheckingOut,
                checkoutError,
            }}
        >
            {children}
            <dialog
                data-checkout-review=""
                ref={dialog}
                aria-label="Review checkout"
                className="m-auto max-h-[88dvh] w-[min(94vw,38rem)] overflow-auto rounded-xl bg-white p-6 text-left text-stone-900 shadow-xl backdrop:bg-black/50"
            >
                {review && review.review.length === items.length && (
                    <form
                        key={review.token}
                        onSubmit={(e) => {
                            e.preventDefault();
                            void commit(new FormData(e.currentTarget).getAll("selected").map(String));
                        }}
                    >
                        <h2 className="font-serif text-3xl">Review your {review.wholesale ? "wholesale " : ""}cart</h2>
                        <p className="my-3 text-sm">
                            Select complete items to check out. Unchecked items stay saved. Confirm the prices below
                            before continuing.
                        </p>
                        {review.review.map((r, i) => {
                            const item = items[i];
                            const reason =
                                r.reason || (!isCheckoutReady(item) ? "Review this product before checkout." : "");
                            return (
                                <div key={item.lineId} className="border-t border-stone-200 py-3">
                                    <label className="flex items-start gap-3">
                                        <input
                                            className="mt-1"
                                            name="selected"
                                            type="checkbox"
                                            value={r.variantId}
                                            disabled={!!reason}
                                            checked={!reason && selection.includes(r.variantId)}
                                            onChange={(e) => {
                                                setCheckoutError("");
                                                setSelection(
                                                    e.target.checked
                                                        ? [...selection, r.variantId]
                                                        : selection.filter((id) => id !== r.variantId),
                                                );
                                            }}
                                        />
                                        <span>
                                            {item.itemName} × {item.quantity}
                                            <br />
                                            <small>{item.graceSku}</small>
                                        </span>
                                    </label>
                                    {reason ? (
                                        <p className="text-sm text-amber-900">
                                            {reason}{" "}
                                            {r.suggestions.map((option) => (
                                                <a key={option.url} href={option.url} className="block underline">
                                                    Review {option.label}
                                                </a>
                                            ))}
                                            {r.limit != null && (
                                                <>
                                                    Available {r.limit}.{" "}
                                                    <button
                                                        type="button"
                                                        className="underline"
                                                        onClick={() => updateQuantity(item.graceSku, r.limit!)}
                                                    >
                                                        Use {r.limit}
                                                    </button>
                                                </>
                                            )}
                                        </p>
                                    ) : (
                                        <p className="text-sm">
                                            {item.unitPrice != null && Math.round(item.unitPrice * 100) !== r.cents && (
                                                <>Previously ${item.unitPrice.toFixed(2)} each. </>
                                            )}
                                            ${(r.cents / 100).toFixed(2)} each · $
                                            {((r.cents * r.quantity) / 100).toFixed(2)}
                                        </p>
                                    )}
                                </div>
                            );
                        })}
                        <p aria-live="polite" className="my-3 font-medium">
                            Selected subtotal ${(total / 100).toFixed(2)}{" "}
                            {total < ORDER_MINIMUM * 100 && (
                                <>· Add ${(ORDER_MINIMUM - total / 100).toFixed(2)} to reach $50</>
                            )}
                        </p>
                        <p role="alert" className="text-sm text-red-800">
                            {checkoutError}
                        </p>
                        <div className="mt-4 flex flex-wrap justify-between gap-3">
                            <button type="button" onClick={() => dialog.current?.close()}>
                                Return to cart
                            </button>
                            <button
                                disabled={isCheckingOut || total < ORDER_MINIMUM * 100}
                                className="rounded bg-stone-900 px-4 py-3 text-white"
                                type="submit"
                            >
                                Confirm selected items
                            </button>
                        </div>
                    </form>
                )}
            </dialog>
        </CartContext.Provider>
    );
}
