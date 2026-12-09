import type { CollectionCardConfig } from "@/lib/shopCollections";
// Homepage query (singleton: uses "homepage" if present, else first homepagePage)
// latestArticles: the three newest published articles, shown on the home cards when none are hand-picked.
export const HOMEPAGE_QUERY = `
  *[_type == "homepagePage"][0] {
    useEditorialArtwork,
    heroSlides[] {
      mediaType,
      image,
      video {
        asset-> {
          url
        }
      },
      videoPoster,
      mobileImage,
      mobileVideo {
        asset-> {
          url
        }
      },
      mobileVideoPoster,
      headline,
      subheadline,
      eyebrow,
      ctaText,
      ctaHref
    },
    heroHotspots[] { _key, x, y, label, detail, href, follows },
    collectionCards[] | order(order asc) { collectionKey, title, subtitle, image, order, enabled },
    buildYourBottle { heading, description, image, buttonLabel, destination },
    mobileHeroMode,
    mobileTagline,
    mobileSectionLabel,
    mobileCategoryCards[] {
      label,
      href,
      image
    },
    startHereEyebrow,
    startHereTitle,
    startHereSubheading,
    startHereCards[] {
      title,
      subtitle,
      href,
      image,
      backgroundColor
    },
    designFamilyCards[] | order(order asc) {
      family,
      title,
      image,
      order
    },
    "latestArticles": *[_type == "journal" && defined(slug.current) && defined(publishedAt)] | order(publishedAt desc)[0...3] {
      _id,
      title,
      "slug": slug.current,
      category,
      excerpt,
      image
    },
    educationPreview {
      sectionTitle,
      sectionEyebrow,
      featuredArticles[]-> {
        _id,
        title,
        "slug": slug.current,
        category,
        excerpt,
        image
      },
      viewAllHref
    },
    megaMenuPanels {
      bottles {
        featuredImage,
        title,
        subtitle,
        href
      },
      closures {
        featuredImage,
        title,
        subtitle,
        href
      },
      specialty {
        featuredImage,
        title,
        subtitle,
        href
      }
    }
  }
`;

// Journal article queries

export const JOURNAL_POSTS_QUERY = `
  *[_type == "journal" && defined(slug.current) && defined(publishedAt)] | order(publishedAt desc) {
    _id,
    title,
    "slug": slug.current,
    category,
    publishedAt,
    estimatedReadTime,
    excerpt,
    image,
    generationSource,
  }
`;

export const JOURNAL_POST_QUERY = `
  *[_type == "journal" && slug.current == $slug][0] {
    _id,
    _updatedAt,
    title,
    "slug": slug.current,
    category,
    publishedAt,
    estimatedReadTime,
    excerpt,
    image,
    content,
    generationSource,
    relatedProducts[]-> {
      _id,
      title,
      "slug": shopifyHandle.current,
    },
  }
`;

export const JOURNAL_SLUGS_QUERY = `
  *[_type == "journal" && defined(slug.current) && defined(publishedAt)] {
    "slug": slug.current
  }
`;

/** The published journal posts /blog/[slug] serves, for /server-sitemap.xml. */
export const JOURNAL_SITEMAP_QUERY = `
  *[_type == "journal" && defined(slug.current) && defined(publishedAt)] | order(publishedAt desc) {
    "slug": slug.current,
    publishedAt,
    _updatedAt
  }
`;

import { unstable_cache } from "next/cache";
import { client, isSanityConfigured } from "./client";
import { authenticatedServerClient, previewServerClient } from "./serverClient";
import {
    assertPreviewPaperDollFamily,
    assertStorefrontPaperDollFamily,
    selectStorefrontPaperDollReleaseCandidate,
    type RenderablePaperDollFamily,
    type StorefrontPaperDollFamily,
} from "@/lib/paper-doll/sanity";
import {
    assertStorefrontCylinderBeautyGallery,
    type StorefrontCylinderBeautyGallery,
} from "@/lib/products/cylinder-beauty-gallery";

export const STOREFRONT_PAPER_DOLL_FAMILY_QUERY = `
  *[_type == "paperDollFamily" && familyKey == $familyKey][0] {
    _id,
    familyKey,
    displayName,
    canvasPreset,
    canvasWidth,
    canvasHeight,
    pipelineVersion,
    assetRevision,
    storefrontReady,
    layerOrderRollon,
    layerOrderSpray,
    layerOrderShortcap,
    layerOrderLotion,
    anchorsJson,
    "currentReleaseReference": currentRelease._ref,
    currentRelease->{
      _id,
      familyKey,
      displayName,
      canvasPreset,
      canvasWidth,
      canvasHeight,
      pipelineVersion,
      assetRevision,
      storefrontReady,
      layerOrderRollon,
      layerOrderSpray,
      layerOrderShortcap,
      layerOrderLotion,
      anchorsJson,
      layerAssets[] {
        _key,
        slot,
        variantKey,
        sourceFilename,
        "imageUrl": image.asset->url,
        "imageWidth": image.asset->metadata.dimensions.width,
        "imageHeight": image.asset->metadata.dimensions.height,
        offsetX,
        offsetY
      },
      assemblyMappings[] {
        _key,
        mappingKey,
        recipeKey,
        graceSku,
        websiteSku,
        bodyVariantKey,
        fitmentVariantKey,
        closureVariantKey,
        overcapVariantKey
      }
    },
    layerAssets[] {
      _key,
      slot,
      variantKey,
      sourceFilename,
      "imageUrl": image.asset->url,
      "imageWidth": image.asset->metadata.dimensions.width,
      "imageHeight": image.asset->metadata.dimensions.height,
      offsetX,
      offsetY
    },
    assemblyMappings[] {
      _key,
      mappingKey,
      recipeKey,
      graceSku,
      websiteSku,
      bodyVariantKey,
      fitmentVariantKey,
      closureVariantKey,
      overcapVariantKey
    }
  }
`;

export const STOREFRONT_CYLINDER_BEAUTY_GALLERY_QUERY = `
  *[
    _type == "paperDollBeautyGallery"
    && familyKey == $familyKey
    && storefrontReady == true
  ][0] {
    _id,
    familyKey,
    displayName,
    canvasWidth,
    canvasHeight,
    referenceRoller,
    referenceCapFinish,
    generator,
    assetRevision,
    storefrontReady,
    heroes[] {
      glassKey,
      glassLabel,
      alt,
      "imageUrl": image.asset->url,
      "imageWidth": image.asset->metadata.dimensions.width,
      "imageHeight": image.asset->metadata.dimensions.height
    }
  }
`;

export const PRODUCT_FAMILY_PAGE_QUERY = `
  *[_type == "productFamilyContent" && family == $family][0] {
    family,
    "familyPageSlug": familyPageSlug.current,
    familyPageEyebrow,
    familyStory,
    familyHeroAlt,
    featuredCohortSlug,
    "familyHeroImageUrl": familyHeroImage.asset->url
  }
`;

// Mega menu panels only (for Navbar)
export const MEGA_MENU_QUERY = `
  *[_type == "homepagePage"][0] {
    megaMenuPanels {
      bottles { featuredImage, title, subtitle, href },
      closures { featuredImage, title, subtitle, href },
      specialty { featuredImage, title, subtitle, href }
    }
  }
`;

// Fetch homepage data (returns null if no document exists or Sanity not configured)
export async function getHomepageData(): Promise<HomepageData | null> {
    if (!isSanityConfigured) return null;
    try {
        return await client.fetch<HomepageData | null>(HOMEPAGE_QUERY);
    } catch {
        return null;
    }
}

// Fetch only mega menu panels (for Navbar)
/**
 * The mega menu is editorial navigation (panel titles, links, images), fetched by the root layout on
 * every request until 7 Nov 2026. It is now cached for 5 minutes across requests and instances; a
 * published menu edit shows within that window. It holds no stock, price or visibility data. A failed
 * fetch throws inside the cache, so a Sanity outage is never cached: the layout gets null and the next
 * request tries again.
 */
export const MEGA_MENU_REVALIDATE_SECONDS = 300;
const loadMegaMenuPanels = unstable_cache(
    async () => {
        const result = await client.fetch<{ megaMenuPanels?: HomepageData["megaMenuPanels"] } | null>(MEGA_MENU_QUERY);
        return result?.megaMenuPanels ?? null;
    },
    ["sanity-mega-menu-panels-v1"],
    { revalidate: MEGA_MENU_REVALIDATE_SECONDS, tags: ["sanity:mega-menu"] },
);

export async function getMegaMenuPanels(): Promise<HomepageData["megaMenuPanels"] | null> {
    if (!isSanityConfigured) return null;
    try {
        return await loadMegaMenuPanels();
    } catch {
        return null;
    }
}

/**
 * Fetch a Paper Doll family only through the strict storefront release gate.
 * A present-but-invalid Sanity document throws with actionable diagnostics;
 * it never silently falls back to legacy dimensions or partial layers.
 */
export async function getStorefrontPaperDollFamily(
    familyKey: string,
): Promise<StorefrontPaperDollFamily | null> {
    if (!isSanityConfigured) return null;
    const family = await client.fetch<unknown>(STOREFRONT_PAPER_DOLL_FAMILY_QUERY, { familyKey });
    if (!family) return null;
    return assertStorefrontPaperDollFamily(selectStorefrontPaperDollReleaseCandidate(family));
}

/** Fetch a structurally valid Paper Doll draft through the private preview client. */
export async function getPreviewPaperDollFamily(
    familyKey: string,
): Promise<RenderablePaperDollFamily | null> {
    if (!previewServerClient) return null;
    const family = await previewServerClient.fetch<unknown>(STOREFRONT_PAPER_DOLL_FAMILY_QUERY, { familyKey });
    if (!family) return null;
    return assertPreviewPaperDollFamily(selectStorefrontPaperDollReleaseCandidate(family));
}

/**
 * Fetch the atomic five-image Cylinder beauty set. A partial or incorrectly
 * sized set is rejected instead of leaking a mixed gallery to the storefront.
 */
export async function getStorefrontCylinderBeautyGallery(
    familyKey: string,
): Promise<StorefrontCylinderBeautyGallery | null> {
    if (!isSanityConfigured) return null;
    const galleryClient = authenticatedServerClient ?? client;
    const gallery = await galleryClient.fetch<unknown>(STOREFRONT_CYLINDER_BEAUTY_GALLERY_QUERY, { familyKey });
    if (!gallery) return null;
    return assertStorefrontCylinderBeautyGallery(gallery);
}

export type ProductFamilyPageContent = {
    family: string;
    familyPageSlug?: string;
    familyPageEyebrow?: string;
    familyStory?: string;
    familyHeroAlt?: string;
    featuredCohortSlug?: string;
    familyHeroImageUrl?: string;
};

export async function getProductFamilyPageContent(
    family: string,
): Promise<ProductFamilyPageContent | null> {
    if (!isSanityConfigured) return null;
    return client.fetch<ProductFamilyPageContent | null>(PRODUCT_FAMILY_PAGE_QUERY, { family });
}

/** A dot on the homepage hero scene; x/y are % of the hero reference still (= the 1536×1024 hero stage). */
export type HeroHotspot = {
    _key: string;
    x: number;
    y: number;
    label?: string;
    detail?: string;
    href?: string;
    follows?: "fixed" | "closure";
};

export type HomepageData = {
    useEditorialArtwork?: boolean;
    collectionCards?: CollectionCardConfig[];
    buildYourBottle?: { heading?: string; description?: string; image?: { asset?: { _ref: string } }; buttonLabel?: string; destination?: string };
    heroSlides?: Array<{
        mediaType?: "image" | "video";
        image?: { asset?: { _ref: string }; _type: string };
        video?: { asset?: { url?: string } };
        videoPoster?: { asset?: { _ref: string } };
        mobileImage?: { asset?: { _ref: string }; _type: string };
        mobileVideo?: { asset?: { url?: string } };
        mobileVideoPoster?: { asset?: { _ref: string } };
        headline?: string;
        subheadline?: string;
        eyebrow?: string;
        ctaText?: string;
        ctaHref?: string;
    }>;
    heroHotspots?: HeroHotspot[];
    mobileHeroMode?: "categories" | "hero";
    mobileTagline?: string;
    mobileSectionLabel?: string;
    mobileCategoryCards?: Array<{
        label: string;
        href: string;
        image?: { asset?: { _ref: string } };
    }>;
    startHereEyebrow?: string;
    startHereTitle?: string;
    startHereSubheading?: string;
    startHereCards?: Array<{
        title: string;
        subtitle?: string;
        href: string;
        image?: { asset?: { _ref: string } };
        backgroundColor?: string;
    }>;
    designFamilyCards?: Array<{
        family: string;
        title: string;
        image?: { asset?: { _ref: string } };
        order?: number;
    }>;
    latestArticles?: Array<{
        _id: string;
        title: string;
        slug?: string;
        category?: string;
        excerpt?: string;
        image?: { asset?: { _ref: string } };
    }>;
    educationPreview?: {
        sectionTitle?: string;
        sectionEyebrow?: string;
        featuredArticles?: Array<{
            _id: string;
            title: string;
            slug?: string;
            category?: string;
            excerpt?: string;
            image?: { asset?: { _ref: string } };
        }>;
        viewAllHref?: string;
    };
    megaMenuPanels?: {
        bottles?: { featuredImage?: { asset?: { _ref: string } }; title?: string; subtitle?: string; href?: string };
        closures?: { featuredImage?: { asset?: { _ref: string } }; title?: string; subtitle?: string; href?: string };
        specialty?: { featuredImage?: { asset?: { _ref: string } }; title?: string; subtitle?: string; href?: string };
    };
};
