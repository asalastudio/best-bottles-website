/**
 * Shopify Commerce Adapter
 *
 * Single module for all Shopify Admin and Storefront API access. Nothing else
 * in the codebase should call Shopify directly — everything goes through here.
 *
 * Capabilities:
 * - SKU → variant resolution (checkout flow)
 * - Product + variant reads by handle, GID, or SKU
 * - Metafield reads for packaging attributes
 * - Inventory level reads
 * - Storefront Cart checkout (Plus headless handoff)
 * - Permalink checkout URL fallback
 */

const API_VERSION = "2025-01";

// ─── Domain helper ────────────────────────────────────────────────────────────

export function getShopifyDomain(): string {
    const raw = process.env.NEXT_PUBLIC_SHOPIFY_STORE_DOMAIN ?? "";
    return raw.replace(/^https?:\/\//, "").replace(/\/$/, "");
}

// ─── Checkout URL builder (no token required) ────────────────────────────────

export interface CheckoutLineItem {
    /** Numeric Shopify variant ID (not the GID) */
    variantId: string;
    quantity: number;
    /** Catalog SKU, written onto Storefront Cart lines when present. */
    sku?: string;
    unitPrice?: number;
}

export function variantMerchandiseId(variantId: string): string {
    const id = numericId(variantId);
    return `gid://shopify/ProductVariant/${id}`;
}

export function getStorefrontAccessToken(): string | null {
    const token = process.env.SHOPIFY_STOREFRONT_TOKEN?.trim();
    return token ? token : null;
}

export interface StorefrontCartCheckout {
    cartId: string;
    checkoutUrl: string;
}

interface StorefrontGqlResult<T> {
    data?: T;
    errors?: Array<{ message: string }>;
}

interface CartCreatePayload {
    cartCreate: {
        warnings: {message:string}[];
        cart: {
            lines:{nodes:{quantity:number; merchandise:{id:string};cost:{totalAmount:{amount:string;currencyCode:string}}}[]};
            id: string;
            checkoutUrl: string;
        } | null;
        userErrors: Array<{
            field?: string[] | null;
            message: string;
        }>;
    };
}

async function storefrontGraphQL<T>(
    query: string,
    variables?: Record<string, unknown>,
): Promise<T> {
    const domain = getShopifyDomain();
    const token = getStorefrontAccessToken();
    if (!domain) {
        throw new Error(
            "NEXT_PUBLIC_SHOPIFY_STORE_DOMAIN is not set — cannot call the Shopify Storefront API.",
        );
    }


    const res = await fetch(
        `https://${domain}/api/${API_VERSION}/graphql.json`,
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                ...(token?{"X-Shopify-Storefront-Access-Token": token}:{}),
            },
            body: JSON.stringify({ query, variables }),
        },
    );

    if (!res.ok) {
        const text = await res.text();
        throw new Error(`Shopify Storefront API ${res.status}: ${text}`);
    }

    const json = (await res.json()) as StorefrontGqlResult<T>;
    if (json.errors?.length) {
        throw new Error(
            `Shopify Storefront GQL: ${json.errors.map((error) => error.message).join(", ")}`,
        );
    }
    if (!json.data) {
        throw new Error("Shopify Storefront GQL: empty data payload");
    }
    return json.data;
}

/**
 * Plus / headless checkout handoff. Creates a real Shopify Cart and returns
 * its hosted checkout URL. Use tokenless Storefront access when no token is configured.
 * Returns null if Shopify refuses or changes the cart. Callers must preserve the pending cart.
 */
export async function createStorefrontCartCheckout(
    items: CheckoutLineItem[],
): Promise<StorefrontCartCheckout | null> {
    const domain = getShopifyDomain();
    const lines = items.filter((item) => {
        const variantId = normalizeShopifyVariantId(item.variantId);
        return Boolean(variantId)
            && Number.isSafeInteger(item.quantity)
            && item.quantity > 0;
    });
    if (!domain || lines.length === 0 || lines.length!==items.length || lines.some(l=>!(Number(l.unitPrice)>0))) return null;

    try {
        const data = await storefrontGraphQL<CartCreatePayload>(
            `mutation CartCreate($input: CartInput!) {
                cartCreate(input: $input) {
                    warnings { message }
                    cart { id checkoutUrl lines(first:100){ nodes { quantity merchandise { ... on ProductVariant { id } } cost { totalAmount { amount currencyCode } } } } }
                    userErrors { field message }
                }
            }`,
            {
                input: {
                    lines: lines.map((item) => {
                        const sku = item.sku?.trim();
                        return {
                            merchandiseId: variantMerchandiseId(item.variantId),
                            quantity: item.quantity,
                            ...(sku
                                ? { attributes: [{ key: "sku", value: sku }] }
                                : {}),
                        };
                    }),
                    attributes: [
                        { key: "channel", value: "headless" },
                        { key: "source", value: "bestbottles.com" },
                    ],
                },
            },
        );

        const userErrors = data.cartCreate.userErrors;
        if (userErrors.length > 0) {
            console.error(
                "[Shopify] cartCreate userErrors:",
                userErrors.map((error) => error.message).join(", "),
            );
            return null;
        }

        const cart = data.cartCreate.cart;
        if (!cart?.id || !cart.checkoutUrl) return null;
        if (
            data.cartCreate.warnings?.length ||
            cart.lines?.nodes.length !== items.length ||
            !items.every((item) =>
                cart.lines.nodes.some(
                    (line) =>
                        line.merchandise.id === variantMerchandiseId(item.variantId) &&
                        line.quantity === item.quantity &&
                        line.cost.totalAmount.currencyCode === "USD" &&
                        Math.round(Number(line.cost.totalAmount.amount) * 100) ===
                            Math.round(Number(item.unitPrice) * 100) * item.quantity,
                ),
            )
        )
            return null;
        return { cartId: cart.id, checkoutUrl: cart.checkoutUrl };
    } catch (err) {
        console.error("[Shopify] Storefront cartCreate failed:", err);
        return null;
    }
}

export type AnonymousCheckoutMode = "storefront" | "anonymous";

export async function resolveAnonymousCheckoutUrl(
    items: CheckoutLineItem[],
): Promise<{
    checkoutUrl: string;
    checkoutMode: AnonymousCheckoutMode;
    cartId?: string;
}> {
    const storefront = await createStorefrontCartCheckout(items);
    if (storefront) {
        return {
            checkoutUrl: storefront.checkoutUrl,
            checkoutMode: "storefront",
            cartId: storefront.cartId,
        };
    }
    throw new Error("Shopify could not verify the full cart.");
}

export function buildCheckoutUrl(items: CheckoutLineItem[]): string {
    const domain = getShopifyDomain();
    // Guard against a missing/blank NEXT_PUBLIC_SHOPIFY_STORE_DOMAIN, which
    // would otherwise produce `https:///cart/...` (empty host) and send the
    // customer to a dead checkout. Throwing lets the caller's error handling
    // surface a "checkout temporarily unavailable" message instead.
    if (!domain) {
        throw new Error(
            "NEXT_PUBLIC_SHOPIFY_STORE_DOMAIN is not set — cannot build a Shopify checkout URL.",
        );
    }
    const lineItems = items.map((i) => `${i.variantId}:${i.quantity}`).join(",");
    return `https://${domain}/cart/${lineItems}`;
}

// ─── Admin API GraphQL client ────────────────────────────────────────────────

interface AdminGqlResult<T> {
    data: T;
    errors?: Array<{ message: string }>;
}

export async function adminGraphQL<T>(
    query: string,
    variables?: Record<string, unknown>,
): Promise<T> {
    const domain = getShopifyDomain();
    const token = process.env.SHOPIFY_ADMIN_TOKEN;

    if (!token) throw new Error("SHOPIFY_ADMIN_TOKEN not set");

    const res = await fetch(
        `https://${domain}/admin/api/${API_VERSION}/graphql.json`,
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "X-Shopify-Access-Token": token,
            },
            body: JSON.stringify({ query, variables }),
        },
    );

    if (!res.ok) {
        const text = await res.text();
        throw new Error(`Shopify Admin API ${res.status}: ${text}`);
    }

    const json = (await res.json()) as AdminGqlResult<T>;
    if (json.errors?.length) {
        throw new Error(
            `Shopify GQL: ${json.errors.map((e) => e.message).join(", ")}`,
        );
    }
    return json.data;
}

// ─── GID helpers ─────────────────────────────────────────────────────────────

export function numericId(gid: string): string {
    return gid.split("/").pop() ?? gid;
}

export function normalizeShopifyVariantId(value: string | null | undefined): string | null {
    const trimmed = value?.trim();
    if (!trimmed) return null;
    return numericId(trimmed);
}

// ─── Variant resolver (SKU → Shopify variant) ───────────────────────────────

export interface ResolvedVariant {
    sku: string;
    variantId: string;
    variantGid: string;
    productGid: string;
    productTitle: string;
    available: boolean;
    price: string;
    /** Max orderable quantity when Shopify tracks inventory with inventoryPolicy=DENY; null when untracked or CONTINUE. */
    maxOrderableQuantity?: number | null;
}

export interface CheckoutVariantState {
    productId?:string;
    variantId: string;
    sku: string;
    available: boolean;
    price: string;
    /** Max orderable quantity when Shopify tracks inventory with inventoryPolicy=DENY; null when untracked or CONTINUE. */
    maxOrderableQuantity?: number | null;
}

function computeMaxOrderableQuantity(node: {
    inventoryQuantity?: number | null;
    inventoryPolicy?: string | null;
    inventoryItem?: { tracked?: boolean | null } | null;
}): number | null {
    if (
        node.inventoryItem?.tracked === true
        && node.inventoryPolicy === "DENY"
        && typeof node.inventoryQuantity === "number"
        && Number.isFinite(node.inventoryQuantity)
    ) {
        return Math.max(0, Math.floor(node.inventoryQuantity));
    }
    return null;
}

/**
 * Re-validates client-carried Shopify variant IDs at checkout time.
 *
 * Cart state lives in localStorage and can outlive a Shopify publication
 * change, so the server must not trust a stored variant ID by itself. Shopify
 * returns HTTP 410 for cart permalinks whose product is draft or unpublished.
 */
export async function resolveCheckoutVariantsByIds(
    variantIds: string[],
): Promise<CheckoutVariantState[]> {
    const ids = [...new Set(
        variantIds
            .map(normalizeShopifyVariantId)
            .filter((id): id is string => Boolean(id)),
    )];
    if (ids.length === 0) return [];

    const data = await adminGraphQL<{
        nodes: Array<{
            id: string;
            sku: string;
            availableForSale: boolean;
            price: string;
            inventoryQuantity?: number | null;
            inventoryPolicy?: string | null;
            inventoryItem?: { tracked?: boolean | null } | null;
            product: {
                id:string;
                status: string;
                publishedAt: string | null;
            };
        } | null>;
    }>(
        `query CheckoutVariantsById($ids: [ID!]!) {
            nodes(ids: $ids) {
                ... on ProductVariant {
                    id
                    sku
                    availableForSale
                    price
                    inventoryQuantity
                    inventoryPolicy
                    inventoryItem { tracked }
                    product { id status publishedAt }
                }
            }
        }`,
        {
            ids: ids.map((id) => `gid://shopify/ProductVariant/${id}`),
        },
    );

    return data.nodes.flatMap((node) => {
        if (!node) return [];
        const maxOrderableQuantity = computeMaxOrderableQuantity(node);
        return [{
            variantId: numericId(node.id),
            productId: node.product.id?.split("/").pop(),
            sku: node.sku,
            price: node.price,
            available:
                node.availableForSale === true
                && node.product.status === "ACTIVE"
                && Boolean(node.product.publishedAt)
                && (maxOrderableQuantity === null || maxOrderableQuantity > 0),
            ...(maxOrderableQuantity !== null ? { maxOrderableQuantity } : {}),
        }];
    });
}

export async function resolveVariantsBySkus(
    skus: string[],
): Promise<ResolvedVariant[]> {
    const resolved: ResolvedVariant[] = [];

    for (const sku of skus) {
        try {
            const data = await adminGraphQL<{
                productVariants: {
                    edges: Array<{
                        node: {
                            id: string;
                            sku: string;
                            availableForSale: boolean;
                            price: string;
                            inventoryQuantity?: number | null;
                            inventoryPolicy?: string | null;
                            inventoryItem?: { tracked?: boolean | null } | null;
                            product: {
                                id: string;
                                title: string;
                                status: string;
                                publishedAt: string | null;
                            };
                        };
                    }>;
                };
            }>(
                `query VariantBySku($query: String!) {
                    productVariants(first: 10, query: $query) {
                        edges {
                            node {
                                id
                                sku
                                availableForSale
                                price
                                inventoryQuantity
                                inventoryPolicy
                                inventoryItem { tracked }
                                product { id title status publishedAt }
                            }
                        }
                    }
                }`,
                { query: `sku:${sku}` },
            );

            const node = data.productVariants.edges.find((edge) => edge.node.sku === sku)?.node;
            if (node) {
                const maxOrderableQuantity = computeMaxOrderableQuantity(node);
                resolved.push({
                    sku: node.sku || sku,
                    variantId: numericId(node.id),
                    variantGid: node.id,
                    productGid: node.product.id,
                    productTitle: node.product.title,
                    available:
                        node.availableForSale === true
                        && node.product.status === "ACTIVE"
                        && Boolean(node.product.publishedAt)
                        && (maxOrderableQuantity === null || maxOrderableQuantity > 0),
                    price: node.price,
                    ...(maxOrderableQuantity !== null ? { maxOrderableQuantity } : {}),
                });
            }
        } catch (err) {
            console.error(`[Shopify] Failed to resolve SKU "${sku}":`, err);
        }
    }

    return resolved;
}

// ─── Product reads ───────────────────────────────────────────────────────────

export interface ShopifyProduct {
    id: string;
    title: string;
    handle: string;
    productType: string;
    status: string;
    descriptionHtml: string;
    images: Array<{ url: string; altText: string | null }>;
    options: Array<{ name: string; values: string[] }>;
    variants: Array<ShopifyVariant>;
    metafields: Array<{ namespace: string; key: string; value: string; type: string }>;
}

export interface ShopifyVariant {
    id: string;
    sku: string;
    title: string;
    price: string;
    availableForSale: boolean;
    selectedOptions: Array<{ name: string; value: string }>;
    inventoryQuantity: number | null;
}

const PRODUCT_FIELDS = `
    id title handle productType status descriptionHtml
    images(first: 10) { edges { node { url altText } } }
    options { name values }
    variants(first: 100) {
        edges {
            node {
                id sku title price availableForSale
                selectedOptions { name value }
                inventoryQuantity
            }
        }
    }
    metafields(first: 20, namespace: "custom") {
        edges { node { namespace key value type } }
    }
`;

function parseProduct(raw: Record<string, unknown>): ShopifyProduct {
    const r = raw as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    return {
        id: r.id,
        title: r.title,
        handle: r.handle,
        productType: r.productType ?? "",
        status: r.status ?? "",
        descriptionHtml: r.descriptionHtml ?? "",
        images: (r.images?.edges ?? []).map((e: any) => e.node), // eslint-disable-line @typescript-eslint/no-explicit-any
        options: r.options ?? [],
        variants: (r.variants?.edges ?? []).map((e: any) => e.node), // eslint-disable-line @typescript-eslint/no-explicit-any
        metafields: (r.metafields?.edges ?? []).map((e: any) => e.node), // eslint-disable-line @typescript-eslint/no-explicit-any
    };
}

export async function getProductByHandle(
    handle: string,
): Promise<ShopifyProduct | null> {
    const data = await adminGraphQL<{
        productByHandle: Record<string, unknown> | null;
    }>(
        `query ProductByHandle($handle: String!) {
            productByHandle(handle: $handle) { ${PRODUCT_FIELDS} }
        }`,
        { handle },
    );
    return data.productByHandle ? parseProduct(data.productByHandle) : null;
}

export async function getProductByGid(
    gid: string,
): Promise<ShopifyProduct | null> {
    const data = await adminGraphQL<{
        product: Record<string, unknown> | null;
    }>(
        `query ProductByGid($id: ID!) {
            product(id: $id) { ${PRODUCT_FIELDS} }
        }`,
        { id: gid },
    );
    return data.product ? parseProduct(data.product) : null;
}

// ─── Paginated product list (for sync/audit) ────────────────────────────────

export async function getAllProducts(
    onPage?: (products: ShopifyProduct[]) => void,
): Promise<ShopifyProduct[]> {
    const all: ShopifyProduct[] = [];
    let cursor: string | null = null;
    let hasNext = true;

    type ProductsPage = {
        products: {
            edges: Array<{ node: Record<string, unknown>; cursor: string }>;
            pageInfo: { hasNextPage: boolean };
        };
    };

    while (hasNext) {
        const afterPart: string = cursor ? `, after: "${cursor}"` : "";
        const query = `{ products(first: 50${afterPart}) {
                edges { cursor node { ${PRODUCT_FIELDS} } }
                pageInfo { hasNextPage }
            } }`;
        const data = await adminGraphQL<ProductsPage>(query);

        const page = data.products.edges.map((edge: { node: Record<string, unknown> }) =>
            parseProduct(edge.node),
        );
        all.push(...page);
        onPage?.(page);

        cursor = data.products.edges.at(-1)?.cursor ?? null;
        hasNext = data.products.pageInfo.hasNextPage;
    }

    return all;
}

// ─── Inventory reads ─────────────────────────────────────────────────────────

export interface InventoryLevel {
    inventoryItemId: string;
    locationId: string;
    available: number;
}

export async function getInventoryLevels(
    inventoryItemIds: string[],
): Promise<InventoryLevel[]> {
    if (inventoryItemIds.length === 0) return [];

    const levels: InventoryLevel[] = [];

    for (const itemId of inventoryItemIds) {
        try {
            const data = await adminGraphQL<{
                inventoryItem: {
                    id: string;
                    inventoryLevels: {
                        edges: Array<{
                            node: {
                                location: { id: string };
                                quantities: Array<{ name: string; quantity: number }>;
                            };
                        }>;
                    };
                } | null;
            }>(
                `query InventoryLevel($id: ID!) {
                    inventoryItem(id: $id) {
                        id
                        inventoryLevels(first: 10) {
                            edges {
                                node {
                                    location { id }
                                    quantities(names: ["available"]) {
                                        name quantity
                                    }
                                }
                            }
                        }
                    }
                }`,
                { id: itemId },
            );

            if (data.inventoryItem) {
                for (const edge of data.inventoryItem.inventoryLevels.edges) {
                    const avail = edge.node.quantities.find(
                        (q) => q.name === "available",
                    );
                    levels.push({
                        inventoryItemId: data.inventoryItem.id,
                        locationId: edge.node.location.id,
                        available: avail?.quantity ?? 0,
                    });
                }
            }
        } catch (err) {
            console.error(
                `[Shopify] Failed to get inventory for ${itemId}:`,
                err,
            );
        }
    }

    return levels;
}

// ─── Metafield definitions (for setup scripts) ──────────────────────────────

export interface MetafieldDefinitionInput {
    name: string;
    namespace: string;
    key: string;
    type: string;
    ownerType: string;
    description?: string;
}

export async function createMetafieldDefinition(
    input: MetafieldDefinitionInput,
): Promise<{ id: string } | null> {
    const data = await adminGraphQL<{
        metafieldDefinitionCreate: {
            createdDefinition: { id: string } | null;
            userErrors: Array<{ message: string }>;
        };
    }>(
        `mutation CreateMetafieldDef($definition: MetafieldDefinitionInput!) {
            metafieldDefinitionCreate(definition: $definition) {
                createdDefinition { id }
                userErrors { message }
            }
        }`,
        {
            definition: {
                name: input.name,
                namespace: input.namespace,
                key: input.key,
                type: input.type,
                ownerType: input.ownerType,
                description: input.description,
            },
        },
    );

    const result = data.metafieldDefinitionCreate;
    if (result.userErrors.length > 0) {
        const msgs = result.userErrors.map((e) => e.message).join(", ");
        if (msgs.includes("already exists")) {
            console.log(
                `[Shopify] Metafield ${input.namespace}.${input.key} already exists, skipping`,
            );
            return null;
        }
        throw new Error(`Metafield creation failed: ${msgs}`);
    }

    return result.createdDefinition;
}
