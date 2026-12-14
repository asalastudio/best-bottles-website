"use client";

import { isTolaApplicator } from "@/lib/products/tola-applicator";
import TolaAssemblyPreview from "@/components/products/TolaAssemblyPreview";
import { cylinderMasterSku } from "@/lib/products/cylinder-master";
import ProductCardImagePreview from "@/components/products/ProductCardImagePreview";
import { getCatalogHeroStyle, type CatalogHero } from "@/lib/products/catalog-heroes";
import { capSwapFraming, capSwapPlateBox, capSwapPlateUrl } from "@/lib/products/catalog-cap-swap";
import { catalogCapOnlySwap, capOnlyBox } from "@/lib/products/catalog-cap-only-swap";
import { useEffect, useState } from "react";
import Image, { getImageProps } from "next/image";
import { CATALOG_CARD_IMAGE_SIZES, type CatalogCardImageLoading } from "@/lib/products/catalog-card-image";
import LocaleLink from "@/components/LocaleLink";
import { useQuery } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { Package } from "@/components/icons";
import { resolveCatalogCardVisual } from "@/lib/products/catalog-card-visual";
import type { ProductCardVariantPreview } from "@/lib/products/product-card-variant-previews";
import { getReconciledLocalSkuImage, isReconciliationSku, isReconciledLocalSkuAssetUrl } from "@/lib/products/reconciled-sku-images";
import { isAssembledOneMlVialImage, isOneMlVialGroup, isOneMlVialStill, oneMlVialApplicator } from "@/lib/products/one-ml-vial-applicators";
import { getBlueHalfDramVialImage, getPdpSkuFallbackImage, isBlueHalfDramVialImage } from "@/lib/products/pdp-sku-image-fallback";
import { componentPortrait } from "@/lib/products/component-portrait";
import ComponentPortraitFrame from "@/components/products/ComponentPortraitFrame";

type Props = {
    title: string;
    catalogHero?: CatalogHero | null;
    imageUrl: string | null;
    heroHoverImageUrl?: string | null;
    href: string;
    variants: ProductCardVariantPreview[];
    family: string | null;
    slug: string;
    /**
     * A cap the buyer picked on the card that is not the one pictured by
     * default. On a hero card its own SKU plate is drawn in the hero's frame
     * (see catalog-cap-swap.ts); with no calibrated plate for that SKU the
     * hero stays (never borrow another finish's photo, never show a mismatch).
     */
    selected?: ProductCardVariantPreview | null;
    /**
     * The picked cap's own approved catalog hero, exact SKU only. Shown when
     * no calibrated swap can draw the pick, so picking a finish never leaves
     * another finish's bottle on screen.
     */
    selectedHero?: CatalogHero | null;
    /** Set for first-row cards so the likely LCP image is not lazy. */
    imageLoading?: CatalogCardImageLoading;
    /** Exact SKU pictured/selected by default before the buyer picks another dot. */
    defaultSku?: string | null;
    /** next/image `sizes` for the card's grid; defaults to the main catalog grid. */
    sizes?: string;
};

/** Hero overlays are drawn with multiply blends, so they keep a higher quality than the default 75. */
const OVERLAY_QUALITY = 90;

function skuOf(variant: ProductCardVariantPreview | null | undefined): string | null {
    return variant?.websiteSku ?? variant?.graceSku ?? null;
}

export default function CatalogCardPreview({ title, catalogHero, imageUrl, heroHoverImageUrl, href, variants, family, slug, selected = null, selectedHero = null, defaultSku = null, imageLoading, sizes = CATALOG_CARD_IMAGE_SIZES }: Props) {
    const [heroHovered, setHeroHovered] = useState(false);
    const [failed, setFailed] = useState<Set<string>>(() => new Set());
    const defaultVariant = (defaultSku ? variants.find((variant) => variant.websiteSku === defaultSku || variant.graceSku === defaultSku) : null) ?? variants[0] ?? null;
    const initialSku = catalogHero?.websiteSku ?? defaultSku ?? skuOf(defaultVariant);
    const singleTola = isTolaApplicator(skuOf(selected) ?? initialSku);
    const masterSku = cylinderMasterSku(skuOf(selected) ?? initialSku);
    const skus = [...new Set([catalogHero ? null : (defaultSku ?? skuOf(defaultVariant)), skuOf(selected)].filter((sku): sku is string => Boolean(sku)))];
    // The approved hero already supplies the default image. Fetch a plate only
    // for a selected finish, or for a card that needs its primary fallback.
    const assemblyPlates = useQuery(api.productPlates.forSkus, !masterSku && !singleTola && skus.length ? { skus } : "skip");
    const assembly = (variant: ProductCardVariantPreview) => {
        const plate = assemblyPlates?.plates[skuOf(variant) ?? ""];
        const vialImage = oneMlVialApplicator(skuOf(variant))?.image;
        return (vialImage ? [vialImage] : [getBlueHalfDramVialImage(skuOf(variant)), plate?.thumb, getReconciledLocalSkuImage(skuOf(variant)), getPdpSkuFallbackImage(skuOf(variant)), variant.imageUrl]).find((url) => url && !failed.has(url));
    };
    const primaryPlate = defaultVariant ? assemblyPlates?.plates[skuOf(defaultVariant) ?? ""] : null;
    const primaryLocal = !isOneMlVialGroup(slug) && !catalogHero && !primaryPlate?.thumb
        ? (getReconciledLocalSkuImage(skuOf(defaultVariant)) ?? getPdpSkuFallbackImage(skuOf(defaultVariant)) ?? getPdpSkuFallbackImage(slug))
        : null;
    const visual = resolveCatalogCardVisual({
        heroImageUrl: primaryLocal && !failed.has(primaryLocal) ? primaryLocal : imageUrl && !failed.has(imageUrl) ? imageUrl : null,
        heroHoverImageUrl: heroHoverImageUrl && !failed.has(heroHoverImageUrl) ? heroHoverImageUrl : null,
        heroHovered,
        fallbackImageUrl: defaultVariant ? assembly(defaultVariant) : null,
    });
    const selectedPlate = selected ? assemblyPlates?.plates[skuOf(selected) ?? ""] : undefined;
    const capOnly = catalogCapOnlySwap(catalogHero, skuOf(selected));
    const capOnlyUrl = selectedPlate?.imageCapOff;
    // Hero card: the picked cap's plate, placed and lit like the hero. Other
    // cards show plates already, so the picked cap's full plate simply replaces it.
    const heroSwap = catalogHero && selected ? capSwapFraming(catalogHero.url) : null;
    const heroSwapUrl = heroSwap ? capSwapPlateUrl(heroSwap, selectedPlate) : null;
    const selectedExactPhoto = selected && (isReconciliationSku(skuOf(selected)) || getBlueHalfDramVialImage(skuOf(selected)))
        ? [getBlueHalfDramVialImage(skuOf(selected)), getReconciledLocalSkuImage(skuOf(selected)), selected.imageUrl].find((url) => url && !failed.has(url))
        : null;
    const selectedVialImage = oneMlVialApplicator(skuOf(selected))?.image;
    const swapUrl = catalogHero
        ? undefined
        : selected
            ? (selectedVialImage ? [selectedVialImage] : [getBlueHalfDramVialImage(skuOf(selected)), selectedPlate?.image, getReconciledLocalSkuImage(skuOf(selected)), selected.imageUrl, assembly(selected)]).find((url) => url && !failed.has(url))
            : undefined;
    const displayImage = selectedVialImage && failed.has(selectedVialImage) ? null : swapUrl ?? visual.url;
    const fail = (url: string) => setFailed((current) => new Set(current).add(url));

    const preloadUrls = heroHoverImageUrl ?? "";
    useEffect(() => {
        if (!preloadUrls || masterSku) return;
        // Warm the exact optimized URL the hover <Image> will request, not the
        // raw original (which would download the full file and then a second copy).
        const images = preloadUrls.split("\n").map((url) => {
            const image = new window.Image();
            if (url.includes(".public.blob.vercel-storage.com/")) {
                image.src = url;
                return image;
            }
            const { props } = getImageProps({ src: url, alt: "", fill: true, sizes });
            if (props.sizes) image.sizes = props.sizes;
            if (props.srcSet) image.srcset = props.srcSet;
            image.src = props.src;
            return image;
        });
        return () => { images.forEach((image) => { image.onload = null; }); };
    }, [preloadUrls, masterSku, sizes]);

    const approvedHero = catalogHero && !("hoverUrl" in catalogHero);
    const exactVariant = variants.find(variant => variant.websiteSku === catalogHero?.websiteSku);

    // The selected exact SKU shares its body and components with PDP and Builder.
    // Keep this ahead of legacy baked-photo swaps so choosing a cap cannot restore old glass.
    if (singleTola) return <LocaleLink href={href} aria-label={`View ${title}`}
        className="relative block aspect-[10/11] w-full overflow-hidden bg-[#f5f3ef]"
        data-visual-mode="fixed-assembly" data-bb-image-audit="catalog-card" data-bb-family={family ?? undefined}
        data-bb-product-group-slug={slug} data-bb-website-sku="GB6TPlGl">
        <TolaAssemblyPreview title={title} />
    </LocaleLink>;

    if (masterSku) {
        return <ProductCardImagePreview productTitle={title}
            defaultImage={{ url: displayImage ?? imageUrl, alt: title }}
            catalogHero={catalogHero ? { ...catalogHero, websiteSku: masterSku } : null}
            productHref={href} variantPreviews={[]} sizes={sizes} imageLoading={imageLoading}
            auditMeta={{ surface: "catalog-card", family, productGroupSlug: slug, websiteSku: masterSku }} />;
    }

    // A listed cap or accessory uses the layers already seated on bottles, at one shared scale.
    // A picked finish only shows its own layers; it never borrows another finish.
    const portraitSku = selected ? skuOf(selected) : catalogHero?.websiteSku ?? skuOf(variants[0]) ?? null;
    const portrait = componentPortrait(portraitSku);
    const portraitKey = portrait?.layers[0]?.url ?? "";
    if (portrait && !failed.has(portraitKey)) {
        const label = selected ? `${title}, ${selected.label}` : title;
        return <LocaleLink href={href} aria-label={`View ${label}`}
            className="group relative block aspect-[10/11] w-full overflow-hidden bg-[#f5f3ef]"
            data-visual-mode="component-portrait" data-testid="catalog-card-component"
            data-bb-image-audit="catalog-card" data-bb-family={family ?? undefined}
            data-bb-product-group-slug={slug} data-bb-website-sku={portraitSku ?? undefined}>
            <ComponentPortraitFrame portrait={portrait} label={label} view="hover"
                eager={imageLoading?.loading === "eager" || Boolean(imageLoading?.preload)}
                onError={() => fail(portraitKey)} />
        </LocaleLink>;
    }

    if (catalogHero && selected && capOnly && capOnlyUrl && !failed.has(capOnlyUrl)) {
        return <LocaleLink href={href} aria-label={`View ${title}, ${selected.label}`}
            className="relative block aspect-[10/11] w-full overflow-hidden bg-[#f5f3ef]"
            data-visual-mode="selected-cap" data-bb-image-audit="catalog-card" data-bb-family={family ?? undefined}
            data-bb-product-group-slug={slug} data-bb-website-sku={skuOf(selected) ?? undefined}>
            <span className="absolute inset-0 block" style={getCatalogHeroStyle(catalogHero)} data-testid="catalog-card-cap-only-swap">
                <Image src={catalogHero.url} alt={`${title}, ${selected.label}`} fill quality={OVERLAY_QUALITY} sizes={sizes} className="object-fill" />
                <span className="absolute block overflow-hidden" style={capOnlyBox(capOnly.patch)} data-testid="catalog-card-cap-patch" aria-hidden>
                    <span className="absolute block" style={capOnlyBox(capOnly.backdrop)}>
                        <Image src={catalogHero.url} alt="" fill quality={OVERLAY_QUALITY} sizes={sizes} className="object-fill" />
                    </span>
                    <span className="absolute block" style={{ ...capOnlyBox(capOnly.plate), mixBlendMode: "multiply" }}>
                        <Image key={capOnlyUrl} src={capOnlyUrl} alt="" fill quality={OVERLAY_QUALITY} sizes={sizes} className="object-fill"
                            onError={() => fail(capOnlyUrl)} />
                    </span>
                </span>
            </span>
        </LocaleLink>;
    }

    if (catalogHero && heroSwap && heroSwapUrl && !failed.has(heroSwapUrl)) {
        // bone × the hero's own shadow × the plate. The wrapper carries the bone
        // and the hero's framing so both multiplies blend inside it (a transform
        // seals a blend, so the backdrop must live on the same element).
        return <LocaleLink href={href} aria-label={`View ${title}, ${selected!.label}`}
            className="relative block aspect-[10/11] w-full overflow-hidden bg-[#f5f3ef]"
            data-visual-mode="selected-cap" data-bb-image-audit="catalog-card" data-bb-family={family ?? undefined}
            data-bb-product-group-slug={slug} data-bb-website-sku={skuOf(selected) ?? undefined}>
            <span className="absolute inset-0 block bg-[#f5f3ef]" style={getCatalogHeroStyle(catalogHero)} data-testid="catalog-card-cap-swap">
                <Image src={heroSwap.shadow} alt="" fill quality={OVERLAY_QUALITY} sizes={sizes} aria-hidden className="object-fill" style={{ mixBlendMode: "multiply" }} />
                <span className="absolute block" style={{ ...capSwapPlateBox(heroSwap), mixBlendMode: "multiply" }}>
                    <Image key={heroSwapUrl} src={heroSwapUrl} alt={`${title}, ${selected!.label}`} fill quality={OVERLAY_QUALITY}
                        className="object-fill" sizes={sizes}
                        onError={() => fail(heroSwapUrl)} />
                </span>
            </span>
        </LocaleLink>;
    }

    // A picked finish with its own approved hero shows that hero when no swap can
    // draw it. While plates load for a calibrated hero the swap may still come,
    // so the card waits rather than flicker between the two.
    if (catalogHero && selected && selectedHero && selectedHero.websiteSku === skuOf(selected)
        && selectedHero.url !== catalogHero.url && !(heroSwap && assemblyPlates === undefined)) {
        return <ProductCardImagePreview
            productTitle={`${title}, ${selected.label}`} defaultImage={{ url: null, alt: `${title}, ${selected.label}` }} catalogHero={selectedHero}
            productHref={href} variantPreviews={[]} sizes={sizes}
            auditMeta={{ surface: "catalog-card", family, productGroupSlug: slug, websiteSku: selectedHero.websiteSku }}
        />;
    }

    // A selected SKU without a calibrated swap still shows its own photograph.
    // Restrict this to the reconciled cohort; an unrelated variant must never
    // inherit another cap's approved hero image.
    if (catalogHero && selected && selectedExactPhoto) {
        return <LocaleLink href={href} aria-label={`View ${title}, ${selected.label}`}
            className="relative block aspect-[10/11] w-full overflow-hidden bg-[#f5f3ef]"
            data-visual-mode="selected-exact-photo" data-bb-image-audit="catalog-card"
            data-bb-family={family ?? undefined} data-bb-product-group-slug={slug}
            data-bb-website-sku={skuOf(selected) ?? undefined}>
            <Image key={selectedExactPhoto} src={selectedExactPhoto} alt={`${title}, ${selected.label}`}
                fill className="object-contain" style={isBlueHalfDramVialImage(selectedExactPhoto)
                    ? { mixBlendMode: "multiply", transform: "translateY(22%) scale(0.41)" }
                    : isReconciledLocalSkuAssetUrl(selectedExactPhoto) ? { mixBlendMode: "multiply" } : undefined}
                sizes={sizes}
                onError={() => fail(selectedExactPhoto)} />
        </LocaleLink>;
    }

    // A picked finish with no hero of its own and no calibrated swap shows its own
    // image down the card chain (plate, then reconciled local, then its usable
    // Convex URL) rather than the group's other-finish hero: picking Silver on the
    // 30 ml Cylinder spray kept the gold photo. The hero stays only while the
    // plates load, or when the pick has no image of its own at all.
    const selectedOwnImage = catalogHero && selected && skuOf(selected) !== catalogHero.websiteSku && assemblyPlates !== undefined
        ? [selectedPlate?.image, getReconciledLocalSkuImage(skuOf(selected)), selected.imageUrl].find((url) => url && !failed.has(url))
        : undefined;
    if (catalogHero && selected && selectedOwnImage) {
        return <LocaleLink href={href} aria-label={`View ${title}, ${selected.label}`}
            className="relative block aspect-[10/11] w-full overflow-hidden bg-[#f5f3ef]"
            data-visual-mode="selected-own-image" data-testid="catalog-card-selected-own-image" data-bb-image-audit="catalog-card"
            data-bb-family={family ?? undefined} data-bb-product-group-slug={slug}
            data-bb-website-sku={skuOf(selected) ?? undefined}>
            <Image key={selectedOwnImage} src={selectedOwnImage} alt={`${title}, ${selected.label}`} fill
                unoptimized={selectedOwnImage.includes(".public.blob.vercel-storage.com/")}
                className="object-contain" style={{ mixBlendMode: "multiply" }} sizes={sizes}
                onError={() => fail(selectedOwnImage)} />
        </LocaleLink>;
    }

    if (catalogHero) {
        return <ProductCardImagePreview
            productTitle={title} defaultImage={{ url: approvedHero ? exactVariant?.imageUrl ?? null : imageUrl, alt: title }} catalogHero={catalogHero}
            productHref={href} variantPreviews={[]} sizes={sizes} imageLoading={imageLoading}
            auditMeta={{ surface: "catalog-card", family, productGroupSlug: slug, websiteSku: approvedHero ? exactVariant?.websiteSku : undefined }}
        />;
    }

    return <LocaleLink href={href} aria-label={`View ${title}`} className={`relative block aspect-[4/3] w-full overflow-hidden sm:aspect-[10/11] ${isReconciledLocalSkuAssetUrl(displayImage) || isOneMlVialStill(displayImage) ? "bg-[#f5f3ef]" : "bg-[#f8f6f2]"}`}
        onPointerEnter={(event) => { if (event.pointerType === "mouse") setHeroHovered(true); }}
        onPointerLeave={() => setHeroHovered(false)} data-visual-mode={swapUrl ? "selected-cap" : visual.mode}
        data-bb-image-audit="catalog-card" data-bb-family={family ?? undefined} data-bb-product-group-slug={slug}
        data-bb-website-sku={skuOf(selected) ?? variants[0]?.websiteSku}>
        {displayImage ? <Image key={displayImage} src={displayImage} alt={selected ? `${title}, ${selected.label}` : title} fill
            unoptimized={displayImage.includes(".public.blob.vercel-storage.com/")}
            className="object-contain" style={isAssembledOneMlVialImage(displayImage) ? { mixBlendMode: "multiply", transform: "scale(0.62)" } : isReconciledLocalSkuAssetUrl(displayImage) ? { mixBlendMode: "multiply" } : undefined}
            sizes={sizes} {...(selected ? {} : imageLoading)}
            onError={() => fail(displayImage)} />
            : <span className="flex h-full flex-col items-center justify-center gap-3 text-xs text-slate"><Package className="h-10 w-10" />Product image coming soon</span>}
    </LocaleLink>;
}
