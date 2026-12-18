import Link from "next/link";
export const dynamic = "force-dynamic";

import { PageHeader } from "@/components/portal/ui";
import CatalogLineItems from "@/components/portal/CatalogLineItems";
import { searchCatalogServer } from "@/lib/catalogServer";
import { buildCatalogLineItems } from "@/lib/products/catalog-line-items";
// Line items resolve heroes on the server: load the full hero tables for this process.
import "@/lib/products/catalog-heroes.server";
import { addToOrderAction } from "../actions";

// One Convex execution reads whole product documents per group, so a larger
// page hits the 16 MB read budget rather than simply being slower.
const PAGE_SIZE = 48;

export default async function PortalCatalog({
    searchParams,
}: {
    searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
    const params = await searchParams;
    const rawQuery = params.q;
    const search = (Array.isArray(rawQuery) ? rawQuery[0] : rawQuery)?.trim() ?? "";

    const requested = Number(params.page);
    const page = Number.isSafeInteger(requested * PAGE_SIZE) && Number.isInteger(requested) && requested > 0 ? requested : 1;
    const pageUrl = (n: number) => {
        const query = new URLSearchParams();
        if (search) query.set("q", search);
        if (n > 1) query.set("page", String(n));
        return query.size ? `/portal/catalog?${query}` : "/portal/catalog";
    };

    // The same server search the storefront runs, so the portal cannot show a
    // different catalogue — or a different price — from the shop.
    const result = await searchCatalogServer({
        filters: { search },
        sort: "featured",
        view: "line",
        limit: PAGE_SIZE,
        cursor: page === 1 ? null : String((page - 1) * PAGE_SIZE),
    });

    const items = buildCatalogLineItems(result);

    return (
        <div className="mx-auto max-w-[1400px] px-4 py-4 lg:px-6 lg:py-6">
            <PageHeader
                eyebrow="Catalogue"
                title="Products"
                subtitle="Search the full catalogue and add what you need straight to your order. Prices shown are your account's tier pricing."
            />

            <CatalogLineItems
                key={JSON.stringify([search, page])}
                items={items}
                totalCount={result.totalCount}
                initialSearch={search}
                addToOrder={addToOrderAction}
            />
            {(page > 1 || result.nextCursor) && (
                <nav aria-label="Catalog pages" className="flex justify-center items-center gap-5 py-5 text-sm">
                    {page > 1 && <Link className="underline p-3" href={pageUrl(page - 1)}>Previous page</Link>}
                    <span aria-current="page">Page {page}</span>
                    {result.nextCursor && <Link className="underline p-3" href={pageUrl(page + 1)}>Next page</Link>}
                </nav>
            )}
        </div>
    );
}
