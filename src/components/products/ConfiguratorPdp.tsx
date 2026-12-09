"use client";

import { useRegion } from "@/components/RegionProvider";
import { useCopy } from "@/i18n/useCopy";

/**
 * ConfiguratorPdp — the guided configurator hero (design handoff
 * `design_handoff_configurator_pdp`, approved 2026-08-31).
 *
 * The shared focused shell keeps one 10:11 stage beside one coherent purchase
 * panel, then stacks them stage-first when its own container gets narrow.
 * Everything INSIDE the <Canvas> belongs to the render design system; this
 * component owns everything outside it.
 *
 * The buy panel is intentionally scoped to the current product application.
 * Glass and real SKU selections resolve through the canonical PDP route; a
 * cross-application comparison belongs in the below-fold discovery section.
 */

import { useMemo, useState, useEffect, type ReactNode, type Ref } from "react";
import dynamic from "next/dynamic";
import {
  Check, ChatCircle, ShoppingBag,
} from "@/components/icons";
import { ArrowLeft, HandGrabbing,
         Copy, Flask as BottleGlyph } from "@phosphor-icons/react";
import { GLASS_PRESETS, type GlassPresetId } from "@/lib/materials/glassPresets";
import { familyForSlugOrDerived, glassFromSlug, type ClosureBase }
  from "@/lib/configurator/families";
import { CLOSURE_META } from "@/lib/configurator/useCases";
import { swatchFor, type SwatchableMaterial } from "@/lib/materials/materialSwatch";
import type { FocusedProductPresentation } from "@/lib/products/focused-product-presentation";
import { componentPhotoSkuBelongsToBase, photoKeysForVariant, resolveCapOptionPhoto } from "@/lib/products/closure-swatch-keys";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../../convex/_generated/api";
import { resolveSelectedSkuKit } from "@/lib/products/pdp-selected-kit";
import PdpPhotoCanvas from "./PdpPhotoCanvas";
import ComponentPortraitFrame from "./ComponentPortraitFrame";
import { componentPortrait } from "@/lib/products/component-portrait";
import { explodedKitFrame, orderExplodedOvercap, REMOVABLE_KIT_SLOTS, withDetachedCapOffsets } from "@/lib/products/kit-frame";
import { capacityMlFromSlug, parseProductSlug } from "@/lib/products/group-variant-intent";
import { pdpStageFrame, pdpStageTransformCss } from "@/lib/products/pdp-stage-frame";
import { hasRegisterBodyPlate } from "@/lib/products/register-stage-bone";
import { isReconciledLocalSkuAssetUrl } from "@/lib/products/reconciled-sku-images";
import { isAssembledOneMlVialImage, isOneMlVialStill } from "@/lib/products/one-ml-vial-applicators";

import { glassSwatchImage } from "@/lib/products/glass-swatches";
import FocusedPdpLayout from "./FocusedPdpLayout";
import type { LocalKitPilot } from "@/lib/products/local-kit-pilot";
import { requiresAssembledClosure, allowsExplodedClosure } from "@/lib/products/closure-presentation";
import PdpStageModeDock from "./PdpStageModeDock";
import {
  getPdpStageModes,
  hasRealPdpDimensions,
  preservePdpStageMode,
  type PdpStageMode,
} from "@/lib/products/pdp-stage-modes";
import type { PdpAnalyticsDimension } from "@/lib/products/pdp-analytics";
import { decodeImage } from "@/lib/paper-doll/decode-image";
import { displayImageUrl } from "@/lib/products/optimizable-image";
import { viewportIsMobile } from "@/lib/products/use-viewport-is-mobile";

/**
 * Fitment swatches are photographs, not colour dots, wherever the closure has
 * been rendered as a component plate (Jordan, 2 Sep: the component contact
 * sheets "would be ideal to use for selecting the fitments"). A bottle SKU and
 * a component SKU meet on the FINISH the reviewed vocabulary reads off each —
 * GBCyl9MtlRollShBlk and CpRoll17-415ShnBlk both say "Shiny Black" — so no new
 * SKU rule is invented here; when no component plate exists the dot stays.
 *
 * Component families are `<closure>-<neck>`; the closure comes from the base
 * the customer is on. A family can carry a neighbour's parts (roll-on-cap-17-415
 * also holds the three lotion pumps), so a swatch never borrows a photograph
 * whose SKU begins with another closure's prefix.
 */
const COMPONENT_FAMILY: Partial<Record<ClosureBase, string>> = {
  roller: "roll-on-cap", sprayer: "sprayer", pump: "lotion-pump", dropper: "dropper", none: "cap-closure",
  // a reducer's cap is a plain screw cap: the 18-415 reducer caps
  // (18-415CpRdcr…) are published in the cap-closure family
  reducer: "cap-closure",
};
const Bottle3DViewer = dynamic(() => import("./Bottle3DViewer"), {
  ssr: false,
  loading: () => (
    <div className="h-full w-full flex items-center justify-center"
         style={{ background: "#a29383" }}>
      <span className="text-xs tracking-eyebrow uppercase text-champagne/70">
        Preparing 3D view
      </span>
    </div>
  ),
});

/** fitment swatch name -> materials.json token. The PDP's cap options are
 *  SKU-derived display names ("Pink", "Shiny Black", "Matte Silver"); the
 *  renderer needs the token that carries the approved material values. */
function capTokenFor(name: string | null | undefined): string {
  const n = (name ?? "").toLowerCase()
    .replace(/^(spray|screw cap|lotion pump|perfume (spray )?pump|roller|roll[-\s]on|dropper|atomizer|reducer|cap[/\s]*closure)\s+/i, "")
    .replace(/\s+tall$/i, "").trim();
  if (n.includes("leather")) {
    if (n.includes("black")) return "LEATHER_BLACK";
    if (n.includes("light brown")) return "LEATHER_LIGHT_BROWN";
    if (n.includes("brown")) return "LEATHER_BROWN";
    if (n.includes("ivory")) return "LEATHER_IVORY";
    if (n.includes("pink")) return "LEATHER_PINK";
  }
  if (n.includes("dot")) {
    if (n.includes("pink")) return "CAP_DOTS_PINK";
    if (n.includes("silver")) return "CAP_DOTS_SILVER";
    return "CAP_DOTS_BLACK";
  }
  if (n.includes("copper")) return "CAP_COPPER";
  if (n.includes("gold")) return n.includes("matte") ? "CAP_MATTE_GOLD" : "CAP_SHINY_GOLD";
  if (n.includes("silver")) return n.includes("matte") ? "CAP_MATTE_SILVER" : "CAP_SHINY_SILVER";
  if (n.includes("white") || n.includes("clear") || n.includes("ivory")) return "CAP_WHITE";
  if (n.includes("pink")) return "CAP_PINK";
  if (n.includes("turquoise")) return "SPRAY_TURQUOISE";
  if (n.includes("red")) return "SPRAY_RED";
  return "CAP_SHINY_BLACK";
}

/** rail tile fills per colourway — glass reads as a gradient, not a dot */
const GLASS_TILE: Record<string, string> = {
  clear: "linear-gradient(150deg,#f7f9f8 0%,#dde3e1 55%,#c9d1cf 100%)",
  frosted: "linear-gradient(150deg,#f4f5f4 0%,#e3e6e4 55%,#d2d6d4 100%)",
  amber: "linear-gradient(150deg,#c98a45 0%,#8a4c16 55%,#5b3010 100%)",
  cobalt: "linear-gradient(150deg,#3f63d6 0%,#1d3aa8 55%,#12246b 100%)",
  swirl: "linear-gradient(150deg,#efe7d8 0%,#dccfb4 55%,#c3b392 100%)",
};

/** sessionStorage key for the customer's current stage mode. */
const STAGE_MODE_KEY = "bb:pdp-stage";

export default function ConfiguratorPdp({
  currentSlug, groupTitle, capacityLabel, priceEach,
  heroImageUrl, onAddToCart, onAskGrace,
  displayName, categoryLabel, inStock = true, caseQty,
  neckSize, capacityText, skuLabel, websiteSku,
  quoteHref, checkoutReady = true, qty = 1, onQtyChange, volumePricing, ctaAnchorRef,
  capOptions, capOptionPhotoKeys, capOptionThumbnails, activeCapOption, onCapOptionChange, capSwatchStyle, glassOptions,
  rollerVariant: rollerVariantProp, rollerVariantsAvailable, onRollerVariantChange, onVariantSelectionChange,
  onProductUrlChange,
  plateImage = null, plateImageCapOff = null, plateIsReleasedHero = false, variantImageUrl = null,
  heightWithCap = null, heightWithoutCap = null, diameter = null, hasApproved3d = false, kitQuery, selectedGraceSku,
  productPresentation, applicator, catalogFamily, localKitPilot, localComponentPreviewSku,
}: {
  currentSlug: string;
  /** paper-doll plate for the SELECTED SKU (productPlates index, served from Vercel Blob): the
   *  stage leads with this photograph; 3D is a toggle on top of it */
  plateImage?: string | null;
  plateImageCapOff?: string | null;
  /** plateImage is a released catalog hero (see withReleasedHeroStages): it is
   *  already framed on its bone canvas, so the stage fills with bone instead
   *  of letterboxing it in white, and the plate calibration is skipped */
  plateIsReleasedHero?: boolean;
  /** the selected SKU's catalogue photograph: the stage's fallback when the
   *  SKU has no plate (never photographed as a plate, or not built yet) */
  variantImageUrl?: string | null;
  heightWithCap?: string | null;
  heightWithoutCap?: string | null;
  diameter?: string | null;
  /** Product-group geometry approval from the focused PDP capability gate. */
  hasApproved3d?: boolean;
  /** Exact selected-SKU kit truth supplied by the focused PDP boundary. */
  kitQuery?: FunctionReturnType<typeof api.productKits.forSku>;
  selectedGraceSku?: string | null;
  productPresentation?: FocusedProductPresentation;
  /** Selected catalog applicator; controls photographic view policy. */
  applicator?: string | null;
  catalogFamily?: string | null;
  localKitPilot?: LocalKitPilot;
  /** Exact SKU admitted by the server's loopback-only component review. */
  localComponentPreviewSku?: string;
  groupTitle: string;          // "Elegant 60 ml"
  capacityLabel: string;       // "Clear glass"
  priceEach: number | null;    // committed group's unit price
  heroImageUrl?: string | null;
  onAddToCart?: () => void;
  onAskGrace?: () => void;
  /** product identity — the panel IS the buy box and leads with it
      (Mobbin verdict 2026-08-31: every strong commerce PDP puts
      title → price → options → CTA above the fold) */
  displayName?: string;
  categoryLabel?: string;      // "Glass Bottle · Cylinder"
  inStock?: boolean;
  caseQty?: number | null;
  /** concise transaction facts beside the purchase CTA */
  neckSize?: string | null;    // "17-415"
  capacityText?: string | null;// "9 ml (0.3 oz)"
  skuLabel?: string | null;
  /** the selected SKU, for the component kit — the stage stacks the kit's
   *  parts when one exists, so changing a cap changes the cap and nothing else */
  websiteSku?: string | null;
  quoteHref?: string;
  /** Lets the product page observe this CTA for the site-level mobile sticky bar. */
  ctaAnchorRef?: Ref<HTMLDivElement>;
  /** False means the selected Shopify variant cannot check out and must quote. */
  checkoutReady?: boolean;
  /** SKU TRUTH for the fitment row: the cap/trim colourways this closure
   *  actually ships in, derived from the group's own variants. A reducer
   *  has ~14 caps, a lotion pump far fewer, a bulb its own colourways —
   *  a single hardcoded palette was wrong for every closure but spray. */
  /** Roller material is a separate catalogue SKU (Metal Roller Ball vs
   *  Plastic Roller Ball), so the chooser is CONTROLLED by the product page:
   *  picking Plastic switches the applicator, and the SKU, plate and price
   *  follow. Uncontrolled (3D-only) when the page passes nothing. */
  rollerVariant?: "metal" | "plastic";
  rollerVariantsAvailable?: Array<"metal" | "plastic">;
  onRollerVariantChange?: (variant: "metal" | "plastic") => void;
  /** Resolves a real in-intent variant at the product-route boundary. */
  onVariantSelectionChange?: (selection: { rollerVariant?: "metal" | "plastic"; capOption?: string }) => void;
  /** A glass sibling is another real product group, never a local preview. */
  onProductUrlChange?: (href: string, dimension?: PdpAnalyticsDimension) => void;
  capOptions?: string[];
  /** per pill, the token swatch names its variants' website SKUs spell — the
   *  component families are keyed by token ("Pink"), the pills by catalogue
   *  colourway ("Pink with Dots"); see src/lib/products/closure-swatch-keys.ts */
  capOptionPhotoKeys?: Record<string, string[]>;
  capOptionThumbnails?: Record<string, string>;
  activeCapOption?: string | null;
  onCapOptionChange?: (name: string) => void;
  capSwatchStyle?: (name: string) => React.CSSProperties;
  /** glass colourways this family sells, for the stage-side rail */
  glassOptions?: Array<{ id: string; label: string; href: string;
                        active: boolean; imageUrl?: string | null }>;
  qty?: number;
  onQtyChange?: (n: number) => void;
  /** One-line volume teaser under Add to Cart; the full table is below the fold. */
  volumePricing?: ReactNode;
}) {
    const { formatPrice } = useRegion();
    const graceCopy = useCopy("grace");
  const isBottle = (productPresentation?.kind ?? "bottle") === "bottle";
  const fam = isBottle ? familyForSlugOrDerived(currentSlug) : null;
  const slugGlass: GlassPresetId = fam ? glassFromSlug(fam, currentSlug) : "clear";
  const [rollerLocal, setRollerLocal] = useState<"metal" | "plastic">("metal");
  const rollerVariant = rollerVariantProp ?? rollerLocal;
  const setRollerVariant = (variant: "metal" | "plastic") => {
    setRollerLocal(variant);
    onRollerVariantChange?.(variant);
    onVariantSelectionChange?.({ rollerVariant: variant });
  };
  const rollerOffered = (variant: "metal" | "plastic") =>
    !rollerVariantsAvailable || rollerVariantsAvailable.includes(variant);
  const assembledOnly = requiresAssembledClosure(applicator, websiteSku);
  const allowExploded = allowsExplodedClosure(applicator, catalogFamily, websiteSku);
  const [withCap, setWithCap] = useState(false);
  // Photographs lead; the 3D viewer is opened by the customer, never for
  // them. Nothing about it -- its chunk, a WebGL context, the GLB -- is
  // paid for until this flips.
  //
  // The choice outlives the page. A glass or closure swap NAVIGATES to the
  // sibling slug, and Next remounts the [slug] segment, so plain state would
  // drop the customer back to the photograph every time they changed
  // colour in 3D (Jordan, 2026-09-01). The mode is kept for the session and
  // re-applied on mount; the server always renders the photograph, so
  // there is nothing to mismatch on hydration.
  const [requestedStageMode, setRequestedStageMode] = useState<PdpStageMode>("photo");
  const show3d = requestedStageMode === "3d";
  // Exploded: the kit's parts slide apart along the axis by the offsets the
  // builder recorded (`exploded.dx/dy`, plate pixels). Only a kitted SKU has
  // them, so the mode is offered only when the stack is on screen.
  const exploded = allowExploded && requestedStageMode === "exploded";
  const [skuCopied, setSkuCopied] = useState(false);
  // URLs whose image element fired onError this session: the stage falls through to
  // the catalogue photograph instead of showing a broken image on white.
  const [brokenPlates, setBrokenPlates] = useState<ReadonlySet<string>>(() => new Set());
  // A pending next-SKU query never inherits a prior kit. The preferred mode
  // may survive loading, but only this SKU's stored kit can expose its layers.
  const pilot = localKitPilot?.sku === websiteSku ? localKitPilot : undefined;
  const kit = resolveSelectedSkuKit({ websiteSku, graceSku: selectedGraceSku }, pilot ? (withCap ? pilot.on : pilot.off) : kitQuery);

  // "Without cap" on a kitted SKU removes the cap PART. The cap-off PLATE swap
  // below still happens, but the kit stacks above the plate, so with the cap
  // part left in the stack the toggle did nothing visible (Jordan, 2 Sep).
  // The body and fitment stay exactly where they were — that is the whole
  // point of a kit — and only the removable closure leaves.
  const targetParts = useMemo(() => {
    if (!kit?.parts?.length) return null;
    const parts = orderExplodedOvercap([...kit.parts].sort((a, b) => a.zOrder - b.zOrder));
    return pilot || assembledOnly || withCap || exploded ? parts : withDetachedCapOffsets(parts);
  }, [kit, withCap, assembledOnly, pilot, exploded]);
  // What is actually on screen: a fully decoded set owned by the current kit.
  // The synchronous SKU gate below prevents an old state value from painting
  // between render and effect cleanup during a variant transition.
  const [shownKit, setShownKit] = useState<{ sku: string; parts: NonNullable<typeof targetParts> } | null>(null);
  useEffect(() => {
    // Pending or no exact kit: never keep another SKU's layers on this stage.
    if (!pilot && kitQuery === undefined) { setShownKit(null); return; }
    // Resolved with no kit — a SKU that was never kitted. The stale stack would
    // otherwise keep showing the PREVIOUS bottle, which is worse than a flat plate.
    if (!kit?.sku || !targetParts?.length) { setShownKit(null); return; }
    let cancelled = false;
    Promise.all(targetParts.map((part) => decodeImage(displayImageUrl(part.image.url))))
      .then(() => { if (!cancelled) setShownKit({ sku: kit.sku, parts: targetParts }); })
      .catch(() => { if (!cancelled) setShownKit(null); });   // fall back to the plate
    return () => { cancelled = true; };
  }, [kit, kitQuery, targetParts, pilot]);
  // A published kit for this exact SKU is capability truth; decoding only
  // controls when its layers are safe to paint.
  const releasedKitAvailable = Boolean(kit?.parts?.length);
  const kitReady = Boolean(kit?.sku && shownKit?.sku === kit.sku && shownKit.parts === targetParts && shownKit.parts.length);
  const kitParts = kitReady ? shownKit!.parts : null;
  const explodedFrame = explodedKitFrame(kitParts ?? []);
  const markPlateBroken = (url: string) => {
    console.error("[plates] image failed to load", url);
    setBrokenPlates((prev) => (prev.has(url) ? prev : new Set(prev).add(url)));
  };
  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(STAGE_MODE_KEY);
      // Below the mobile PDP breakpoint this stage is display:none; never
      // mount a hidden WebGL viewer there (the mobile PDP has no 3D phase).
      if (saved === "3d" && viewportIsMobile()) return;
      if (saved === "photo" || saved === "3d" || saved === "exploded" || saved === "dimensions") {
        setRequestedStageMode(saved);
      }
    } catch {}
  }, []);
  const pickMode = (mode: PdpStageMode) => {
    setRequestedStageMode(mode);
    try { window.sessionStorage.setItem(STAGE_MODE_KEY, mode); } catch {}
  };
  const glass: GlassPresetId = slugGlass;
  const committedToken = currentSlug.split("-").pop() ?? "";
  const committedBase: ClosureBase =
    fam?.closureFromSlug[committedToken]
    ?? (!isBottle ? "none" : /roll-?on/.test(currentSlug) ? "roller" : fam?.derived ? "none" : "sprayer");

  const [capMatLocal, setCapMat] = useState("ANSP_BLACK");
  const [trimMatLocal, setTrimMat] = useState(
    fam?.trims?.[0] ?? "CAP_SHINY_BLACK");
  // when the fitment row is SKU-driven, the selected colourway is the
  // material for both the cap and the spray/pump trim
  const skuToken = capOptions?.length ? capTokenFor(activeCapOption) : null;
  const capMat = skuToken ?? capMatLocal;
  const trimMat = skuToken ?? trimMatLocal;
  const [mats, setMats] = useState<Record<string, SwatchableMaterial> | null>(null);
  useEffect(() => {
    let dead = false;
    fetch("/models/materials.json").then((r) => r.json())
      .then((j) => { if (!dead) setMats(j.materials); }).catch(() => {});
    return () => { dead = true; };
  }, []);

  const activeBase = committedBase;

  // a roll-on SKU with a cap colourway IS a capped product ("Pink Dotted
  // Cap") — render the cap by default; the toggle can still remove it
  useEffect(() => {
    setWithCap((committedBase === "roller" || committedBase === "reducer")
      && (capOptions?.length ?? 0) > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSlug, committedBase]);

  // warm the sibling colourway bodies: same family, so a swap should not
  // hit a loader
  useEffect(() => {
    if (!fam || fam.photoOnly) return;
    // The mobile PDP never shows 3D: no GLB warming for a stage nobody sees.
    if (viewportIsMobile()) return;
    const ids = new Set<string>([fam.bodyDefault]);
    for (const g of fam.glasses) {
      const b = fam.bodyForGlass?.[g];
      if (b) ids.add(b);
    }
    // drei (and three.js with it) loads here on demand, not with the page:
    // photo-only and mobile PDPs never need it. Same module instance as the
    // viewer's, so the warmed GLBs land in the cache the viewer reads.
    let cancelled = false;
    void import("@react-three/drei").then(({ useGLTF }) => {
      if (cancelled) return;
      for (const id of ids) {
        try { useGLTF.preload(`/models/bodies-thickness/${id}.glb`); } catch {}
      }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [fam]);

  const activeMeta = activeBase === "none" ? null : CLOSURE_META[activeBase] ?? null;
  // bulb has no live 3D (parked): the stage shows the product photo
  // Without a plate the stage shows a photograph, never nothing: the SKU's
  // own catalogue image first, then the group's hero.
  const photoFallback =
    variantImageUrl
    ?? heroImageUrl
    ?? null;

  // antique maps to "none": the geometry is parked, the photo fallback
  // covers the stage (decision 2026-08-31)
  const CLOSURE_MODE: Record<ClosureBase, string> = {
    none: "none", roller: "roller", reducer: "reducerCapped", dropper: "dropper",
    antique: "none", antiqueTassel: "none", sprayer: "sprayer", pump: "pump",
  };
  /** which closures can wear a cap/overcap on top */
  const CAPPABLE: Partial<Record<ClosureBase, string>> = {
    none: "capped", roller: "rollerCapped", reducer: "reducerCapped",
    sprayer: "sprayerCapped", pump: "pumpCapped",
  };
  const kitHasCap = Boolean(kit?.parts?.some((p) => REMOVABLE_KIT_SLOTS.has(p.slot)));

  // photographed fitment swatches for this closure at this neck (see COMPONENT_FAMILY)
  const componentFamilyId = neckSize && COMPONENT_FAMILY[activeBase]
    ? `${COMPONENT_FAMILY[activeBase]}-${neckSize}` : null;
  const componentPlates = useQuery(api.productPlates.byFamily,
    componentFamilyId ? { familyId: componentFamilyId, limit: 200 } : "skip");
  // At some necks the plain screw caps were published into the roll-on-cap
  // family (13-415: CP13-415Gl, CP13-415Sl, … beside CPRoll13-415…), so a
  // bottle on its cap has no cap-closure family to draw from. Read the
  // roll-on-cap family too and keep only its non-roll-on rows.
  const wantsCapFallback = (activeBase === "none" || activeBase === "reducer") && Boolean(neckSize)
    && componentPlates !== undefined && (componentPlates?.page.length ?? 0) === 0;
  const fallbackCapPlates = useQuery(api.productPlates.byFamily,
    wantsCapFallback ? { familyId: `roll-on-cap-${neckSize}`, limit: 200 } : "skip");
  const thumbBySwatch = useMemo(() => {
    const out = new Map<string, string>();
    const rows = [
      ...(componentPlates?.page ?? []),
      ...(fallbackCapPlates?.page ?? []).filter((row) => row.websiteSku && /^CP(?!Roll)/i.test(row.websiteSku)),
    ];
    for (const row of rows) {
      if (!row.websiteSku || !componentPhotoSkuBelongsToBase(activeBase, row.websiteSku)) continue;
      const finish = photoKeysForVariant({ websiteSku: row.websiteSku })[0];
      if (finish && !out.has(finish)) out.set(finish, row.thumb);
    }
    return out;
  }, [componentPlates, fallbackCapPlates, activeBase]);
  // The toggle is offered for every closure that can wear a cap; whether it
  // can actually show both states depends on a cap-off photograph (or live
  // geometry / a kit) existing for the selected colourway. It never vanishes
  // between colourways — it disables and says why (2026-09-02: on 5 ml
  // cobalt roll-on, 8 of 18 colourways have no cap-off plate yet, and the
  // control disappearing read as "the toggle is broken").
  const canCap = !assembledOnly && CAPPABLE[activeBase] != null;
  const capToggleLive = canCap
    && ((show3d && Boolean(fam) && !fam?.photoOnly) || Boolean(plateImageCapOff) || kitHasCap);
  const closureFor = (base: ClosureBase) =>
    ((withCap && CAPPABLE[base]) || CLOSURE_MODE[base]) as
      import("./Bottle3DViewer").ClosureMode;

  const isAntiquePreview = activeBase === "antique" || activeBase === "antiqueTassel";

  /* ---------------------------------------------------------- the stage */
  // the plate for the selected SKU; cap-off plate when the cap is lifted
  const capOff = !assembledOnly && !withCap;
  // Exact recovered CAP OFF photographs stay on stage. Kit parking is only
  // for colourways that have no cap-off raster. Keep those kits in BOTH cap
  // states so toggling a cap cannot swap sources and resize the glass.
  const preferKitPair = !assembledOnly && kitReady && !plateImageCapOff
    && kitParts?.some(part => REMOVABLE_KIT_SLOTS.has(part.slot));
  const wantedPlate = (capOff && plateImageCapOff) ? plateImageCapOff : plateImage;
  const plate = wantedPlate && !brokenPlates.has(wantedPlate) ? wantedPlate : null;
  const reviewingComponents = Boolean(localComponentPreviewSku && localComponentPreviewSku === kit?.sku);
  const showKitLayers = kitReady && (reviewingComponents || Boolean(pilot) || exploded || preferKitPair || !plate);
  const slugParts = parseProductSlug(currentSlug);
  const capacityMl = slugParts?.capacityMl ?? capacityMlFromSlug(currentSlug);
  const heroStage = plateIsReleasedHero && !showKitLayers;
  const boneStage = heroStage || (showKitLayers && hasRegisterBodyPlate(kitParts));
  const stageTransform = exploded
    ? `translate(${explodedFrame.x}%, ${explodedFrame.y}%) scale(${explodedFrame.scale})`
    : heroStage ? "none" : pdpStageTransformCss(pdpStageFrame({
        family: catalogFamily,
        capacityMl,
        color: slugParts?.color,
        view: capOff ? "capOff" : "assembled",
        parts: showKitLayers ? kitParts : null,
        hasCapOffPlate: Boolean(plateImageCapOff),
      }));
  // A photo-only family (no approved geometry) never shows 3D; otherwise the
  // customer opens it. A plate outranks the catalogue photo: it is the exact
  // configuration, the photo is the group's hero.
  const has3d = hasApproved3d && Boolean(fam) && !fam?.photoOnly;
  const dimensions = { heightWithCap, heightWithoutCap, diameter };
  const showDimensions = requestedStageMode === "dimensions" && hasRealPdpDimensions(dimensions);
  const componentPhoto = componentPortrait(websiteSku);
  const portraitHasCap = Boolean(componentPhoto?.capOn?.layers.length) && !showDimensions;
  const showPlate = !(show3d && has3d) && Boolean(plate);
  const showPhoto = !showPlate && !(show3d && has3d) && Boolean(photoFallback);
  const showLive3d = !showPlate && !showPhoto && has3d;
  const stage = (
    <div className={`relative h-full w-full overflow-hidden ${showPhoto && (isReconciledLocalSkuAssetUrl(photoFallback) || isOneMlVialStill(photoFallback)) ? "bg-[#f5f3ef]" : ""}`}>
      {showDimensions ? (
        <div className="flex h-full w-full items-center justify-center bg-linen px-8 py-10">
          <div className="w-full max-w-sm border-y border-champagne/70">
            <p className="py-4 font-serif text-2xl text-obsidian">Product dimensions</p>
            <dl>
              {heightWithCap?.trim() ? <DimensionRow label="Height with cap" value={heightWithCap} /> : null}
              {heightWithoutCap?.trim() ? <DimensionRow label="Height without cap" value={heightWithoutCap} /> : null}
              {diameter?.trim() ? <DimensionRow label="Diameter" value={diameter} /> : null}
            </dl>
          </div>
        </div>
      ) : componentPhoto ? (
        <div className="relative h-full w-full bg-[#f5f3ef]" data-visual-mode="component-portrait" data-bb-website-sku={websiteSku ?? undefined}>
          <ComponentPortraitFrame portrait={componentPhoto} label={groupTitle} eager
            view={withCap ? "capOn" : "capOff"} />
        </div>
      ) : showPlate ? (
        <div className={`relative h-full w-full ${boneStage ? "bg-bone" : "bg-white"}`} data-paper-doll={showKitLayers ? "kit" : heroStage ? "hero" : "plate"}>
          {/* Capacity standard + CAP OFF fit from pdp-capacity-standards.json.
              Circle 15 ml glass is locked smaller than 30 ml; a detached cap
              may shrink the composition but never grow the bottle. */}
          <PdpPhotoCanvas>
          <div className="absolute inset-0 transition-transform duration-500 motion-reduce:transition-none"
               style={{ transformOrigin: "0 0", transform: stageTransform }}
               data-pdp-stage-frame="">
          {/* The flat plate: first paint, and what stays if the kit never arrives.
              Once the stack is up the plate is dropped entirely — leaving it
              mounted made every colourway change refetch a plate nobody sees. */}
          {!showKitLayers && (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={plate!} src={displayImageUrl(plate!)} alt={`${groupTitle} — ${activeMeta?.name ?? ""}`}
                 width={1000} height={1100} decoding="async"
                 onError={() => markPlateBroken(plate!)}
                 className="absolute inset-0 h-full w-full object-contain" />
          )}
          {/* the kit, stacked in z-order. Every part was written on the plate's
              own canvas, so they need no positioning here -- they line up by
              construction, which is what keeps the bottle still. */}
          {showKitLayers && kitParts?.map((part) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={part.slot} src={displayImageUrl(part.image.url)}
                 alt={part.slot === "body" ? `${groupTitle} bottle` : `${part.slot} — ${part.variantKey ?? ""}`}
                 width={part.image.width} height={part.image.height} decoding="async"
                 style={{
                   zIndex: part.zOrder,
                   // offsets are plate pixels on a 1000x1100 canvas; the image IS the
                   // canvas here, so a percentage of its own box is the same distance
                   transform: exploded || (capOff && REMOVABLE_KIT_SLOTS.has(part.slot))
                     ? `translate(${(part.exploded.dx / 10).toFixed(2)}%, ${(part.exploded.dy / 11).toFixed(2)}%)`
                     : "translate(0, 0)",
                 }}
                 className="absolute inset-0 h-full w-full object-contain transition-transform
                            duration-500 ease-[cubic-bezier(.4,0,.2,1)]
                            motion-reduce:transition-none motion-reduce:duration-0" />
          ))}
          </div>
          </PdpPhotoCanvas>
        </div>
      ) : showPhoto ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={displayImageUrl(photoFallback!)} alt={`${groupTitle} — ${activeMeta?.name ?? ""}`}
             className="h-full w-full object-contain"
             style={isAssembledOneMlVialImage(photoFallback) ? { mixBlendMode: "multiply", transform: "scale(0.62)" } : isReconciledLocalSkuAssetUrl(photoFallback) ? { mixBlendMode: "multiply" } : undefined} />
      ) : showLive3d && fam ? (
        <Bottle3DViewer
          bodyId={fam.bodyForGlass?.[glass] ?? fam.bodyDefault}
          finish={fam.finish}
          glass={glass}
          closure={closureFor(activeBase)}
          capMat={capMat}
          rollerVariant={rollerVariant}
          trimMat={trimMat}
          backdrop="#a29383"
          className="h-full w-full"
          fill
        />
      ) : null}

      {/* mode badge, and the cap pill opposite it — both on the stage, where
          the design puts them; the pill is the same withCap the panel drives */}
      <div className="absolute top-3.5 left-3.5 right-3.5 z-[40] flex items-center justify-between gap-3 pointer-events-none">
        {/* The plain photograph carries no badge: the mode bar below the stage
            already says so, and the chip read as a label on the product. */}
        {!showDimensions && exploded && kitReady ? (
          <button type="button" onClick={() => pickMode("photo")}
                  className="pointer-events-auto flex min-h-11 items-center gap-2 rounded-[3px] bg-obsidian px-3 py-2 text-xs font-semibold text-white shadow-sm hover:bg-obsidian/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-muted-gold">
            <ArrowLeft className="h-4 w-4" aria-hidden />
            <span>Back to photo</span>
          </button>
        ) : (!showDimensions && showLive3d) ? (
          <span className="flex items-center gap-1.5 rounded-[3px] px-2.5 py-1.5 backdrop-blur"
                style={{ background: "rgba(29,29,31,.85)" }}>
            <span className="h-1.5 w-1.5 rounded-full bg-muted-gold" />
            <span className="text-2xs font-semibold uppercase tracking-label text-white whitespace-nowrap">
              {showLive3d ? "Live 3D" : "Exploded view"}
            </span>
          </span>
        ) : <span />}
        {(canCap || portraitHasCap) && (
          <button type="button" onClick={() => setWithCap((v) => !v)}
                  aria-pressed={withCap} aria-label="Cap on or off"
                  disabled={!capToggleLive && !portraitHasCap}
                  title={capToggleLive || portraitHasCap ? undefined : "Cap-off photograph not published for this colourway yet"}
                  className="pointer-events-auto flex items-center gap-2.5 disabled:cursor-not-allowed disabled:opacity-40">
            <span className="text-2xs font-semibold uppercase tracking-label text-obsidian whitespace-nowrap">
              {withCap ? "Cap on" : "Cap off"}
            </span>
            <span className={`relative block h-[30px] w-[52px] rounded-full border border-champagne/80
                              transition-colors duration-200
                              ${withCap ? "bg-obsidian" : "bg-linen/95"}`}>
              <span className={`absolute top-[2px] block h-6 w-6 rounded-full bg-white shadow-[0_1px_3px_rgba(29,29,31,.3)]
                                transition-[left] duration-200 ease-[cubic-bezier(.4,0,.2,1)]
                                ${withCap ? "left-[24px]" : "left-[2px]"}`} />
            </span>
          </button>
        )}
      </div>

      {/* drag affordance */}
      {showLive3d && !showDimensions && (
        <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-center
                        gap-2 text-sm text-white/85 pointer-events-none">
          <HandGrabbing className="h-4 w-4" />
          <span>Drag to rotate</span>
        </div>
      )}
    </div>
  );

  // 3D is opt-in, and the switch sits right below the image (Jordan,
  // 2026-09-01) -- never in front of the photograph
  // Photo | 3D | Exploded — one configuration, three ways of looking at it.
  // 3D is offered when the family has approved geometry; Exploded when the
  // SKU's kit is on screen (the parts carry their own offsets).
  // The bar reports what the stage is SHOWING, not what was asked for. A SKU
  // with no plate and no catalogue photograph in a family that has geometry
  // falls through to Live 3D; the bar used to keep "Photo" lit while the 3D
  // rendered, and a closure click that landed on a sibling with a plate then
  // flipped it back (Jordan, 2 Sep, the 100 ml reducer mid-publish).
  const modes = getPdpStageModes({
    hasApprovedImageOrPlate: Boolean(plate || photoFallback),
    hasApprovedGeometry: has3d,
    hasReleasedExplodedKit: releasedKitAvailable,
    applicator, websiteSku,
    dimensions,
    photoOnly: fam?.photoOnly,
    productFamily: catalogFamily ?? (displayName?.toLowerCase().includes("diva") ? "Diva" : groupTitle.split(" ")[0]),
  });
  const stageMode: PdpStageMode | null = showDimensions
    ? "dimensions"
    : exploded && releasedKitAvailable
      ? "exploded"
    : showLive3d
      ? "3d"
      : preservePdpStageMode("photo", modes);
  useEffect(() => {
    if (kitQuery === undefined) return;
    const preserved = preservePdpStageMode(requestedStageMode, modes);
    if (preserved && preserved !== requestedStageMode) pickMode(preserved);
    // Mode capabilities are primitive truth values; keeping the array out of
    // this dependency list prevents an effect on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedStageMode, has3d, releasedKitAvailable, plate, photoFallback, heightWithCap, heightWithoutCap, diameter, kitQuery, assembledOnly, allowExploded]);
  const stageToggle = (
    <PdpStageModeDock modes={modes} activeMode={stageMode} onModeChange={pickMode} />
  );

  /* ----------------------------------------------- swatch rows (seam) */
  const finishRow = (compact = false, eyebrow = "3. Closure Finish") => {
    // SKU truth first: what this closure actually ships in
    if (capOptions && capOptions.length > 0) {
      return (
        <div>
          <p className="text-2xs font-semibold uppercase tracking-label">
            <span className="text-slate">{eyebrow}</span>
            <span className="text-slate"> · </span>
            <span className="text-obsidian normal-case tracking-normal text-caption">
              {activeCapOption ?? capOptions[0]}
            </span>
          </p>
          <div data-testid="pdp-closure-rail" className="mt-2.5 flex max-w-full items-center gap-3 overflow-x-auto pb-1">
            {capOptions.map((name) => {
              const photo = capOptionThumbnails?.[name] ?? resolveCapOptionPhoto(name, thumbBySwatch, capOptionPhotoKeys);
              return (
                // A photographed closure is a tall, narrow thing: in a 32 px circle it
                // read as a stripe (the cap fills a third of its square thumb). So a
                // photo chip is a small cap-shaped tile with the whole cap in frame,
                // the way the design draws its finish swatches; a colour stays a dot.
                <button key={name} type="button"
                        onClick={() => {
                          onCapOptionChange?.(name);
                          onVariantSelectionChange?.({ capOption: name });
                        }}
                        aria-label={name} aria-pressed={activeCapOption === name}
                        title={name} data-swatch={photo ? "photo" : "colour"}
                        className={`overflow-hidden transition-all duration-200
                                    focus-visible:outline-2 focus-visible:outline-offset-2
                                    focus-visible:outline-muted-gold
                                    ${photo ? "min-h-11 min-w-11 h-14 w-11 rounded-[3px] bg-white" : "min-h-11 min-w-11 h-11 w-11 rounded-full"}
                                    ${activeCapOption === name
                                      ? "outline outline-2 outline-offset-2 outline-obsidian"
                                      : "ring-1 ring-champagne hover:ring-ash"}`}
                        style={photo ? undefined : capSwatchStyle?.(name)}>
                  {photo && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={displayImageUrl(photo, 256)} alt="" decoding="async" loading="eager"
                         className="h-full w-full object-contain scale-[1.9] translate-y-[4%]" />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      );
    }
    const isBulb = isAntiquePreview;
    const trims = fam?.trims ?? [];
    return (
      <div className={compact ? "space-y-3" : "space-y-4"}>
        {isBulb && (
          <SwatchRow
            eyebrow="Bulb" mats={mats}
            options={["ANSP_BLACK","ANSP_WHITE","ANSP_RED","ANSP_PINK",
                      "ANSP_LAVENDER","ANSP_SILVER","ANSP_IVORY","ANSP_GOLD"]}
            names={{ ANSP_BLACK:"Black", ANSP_WHITE:"White", ANSP_RED:"Red",
                     ANSP_PINK:"Pink", ANSP_LAVENDER:"Lavender",
                     ANSP_SILVER:"Silver", ANSP_IVORY:"Ivory", ANSP_GOLD:"Gold" }}
            value={capMat} onChange={setCapMat}
          />
        )}
        <SwatchRow
          eyebrow="Fitment" mats={mats}
          options={trims}
          names={{ CAP_SHINY_BLACK:"Shiny black", CAP_SHINY_GOLD:"Shiny gold",
                   CAP_MATTE_GOLD:"Matte gold", CAP_MATTE_SILVER:"Matte silver",
                   CAP_SHINY_SILVER:"Shiny silver", CAP_COPPER:"Copper",
                   SPRAY_TURQUOISE:"Turquoise", SPRAY_RED:"Red" }}
          value={trimMat} onChange={setTrimMat}
        />
      </div>
    );
  };

  /* --------------------------------------------- identity header */
  const identity = (
    <header>
      {categoryLabel && (
        <p className="text-xs uppercase tracking-eyebrow font-semibold
                      text-gold-dim">
          {categoryLabel}
        </p>
      )}
      <h1 className="font-serif font-medium text-[30px] leading-[1.12]
                     tracking-[-0.02em] text-obsidian mt-1.5">
        {displayName ?? `${groupTitle} · ${capacityLabel}`}
      </h1>
    </header>
  );

  /* spec strip — the certainty facts inline (BuildDirect's dimension row,
     recast for B2B packaging: fitment is the consequential spec) */
  const specStrip = (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-1.5 border-y
                    border-champagne/50 py-2.5 mt-4">
      {neckSize && (
        <span className="text-sm text-obsidian">
          <span className="text-slate">Neck</span>{" "}
          <span className="font-semibold">{neckSize}</span>
        </span>
      )}
      {capacityText && (
        <span className="text-sm text-obsidian">
          <span className="text-slate">Capacity</span>{" "}
          <span className="font-semibold">{capacityText}</span>
        </span>
      )}
      {caseQty ? (
        <span className="text-sm text-obsidian">
          <span className="text-slate">Case</span>{" "}
          <span className="font-semibold">{caseQty}</span>
        </span>
      ) : null}
      {skuLabel && (
        <span className="text-spec text-slate font-mono">{skuLabel}</span>
      )}
    </div>
  );

  /* Selected-SKU unit and case price stay in the buy column. The full
     volume table lives below the fold so configurators stay visible. */
  const tierPrice = priceEach;
  const priceBlock = (
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 mt-3.5">
      {priceEach != null && (
        <p className="text-[28px] font-semibold text-obsidian tabular-nums leading-none">
          {formatPrice(priceEach)}
          <span className="text-sm font-normal text-slate ml-1.5">/each</span>
        </p>
      )}
      <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full
                        text-xs uppercase tracking-label font-semibold border
                        ${inStock
                          ? "text-[#1F6B49] border-[#2E9E6B]/30 bg-[#2E9E6B]/10"
                          : "text-amber-700 border-amber-300 bg-amber-50"}`}>
        <span className={`h-1.5 w-1.5 rounded-full
                          ${inStock ? "bg-[#2E9E6B]" : "bg-amber-500"}`} />
        {inStock ? "Available to order" : "Confirm availability"}
      </span>
    </div>
  );

  /* CTA stack — quantity + add to cart, then the working price summary.
     The sample CTA was retired 2026-09-02: samples go through the quote
     flow and Grace, not a second button competing with the cart. */
  const ctaStack = (
    <div ref={ctaAnchorRef} className="mt-4" data-testid="pdp-focused-cta">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm">
        <span className="font-semibold tabular-nums text-obsidian">
          {tierPrice != null ? `${formatPrice(tierPrice)} /ea` : "Price on request"}
        </span>
        {caseQty && tierPrice != null ? (
          <span className="text-slate">
            {formatPrice((tierPrice * caseQty))} per case of {caseQty.toLocaleString()}
          </span>
        ) : null}
      </div>
      <div className="flex flex-wrap items-stretch gap-3">
        <div className="flex items-center border border-champagne rounded-[3px]">
          <button type="button" aria-label="Decrease quantity"
                  onClick={() => onQtyChange?.(Math.max(1, qty - 1))}
                  className="px-3.5 py-2.5 text-obsidian hover:text-muted-gold
                             transition-colors duration-200">−</button>
          <input type="number" min={1} inputMode="numeric" aria-label="Quantity"
                 value={qty}
                 onChange={(event) => {
                   const next = Number(event.target.value);
                   onQtyChange?.(Number.isFinite(next) ? Math.max(1, Math.floor(next)) : 1);
                 }}
                 className="w-12 min-w-0 bg-transparent text-center text-md font-semibold text-obsidian tabular-nums" />
          <button type="button" aria-label="Increase quantity"
                  onClick={() => onQtyChange?.(qty + 1)}
                  className="px-3.5 py-2.5 text-obsidian hover:text-muted-gold
                             transition-colors duration-200">+</button>
        </div>
        {caseQty && caseQty > 1 ? (
          <button type="button"
                  aria-label={`Set quantity to one case of ${caseQty}`}
                  onClick={() => onQtyChange?.(caseQty)}
                  className="px-3 text-sm font-semibold text-obsidian border border-champagne rounded-[3px]
                             hover:border-muted-gold focus-visible:outline-2 focus-visible:outline-offset-2
                             focus-visible:outline-muted-gold">
            1 case
          </button>
        ) : null}
        {checkoutReady ? (
          <button type="button" onClick={onAddToCart}
                  className="flex-1 min-w-32 flex items-center justify-center gap-2 py-2.5
                             border border-obsidian text-obsidian text-md font-semibold
                             rounded-[3px] transition-colors duration-200
                             hover:bg-obsidian hover:text-white
                             focus-visible:outline-2 focus-visible:outline-offset-2
                             focus-visible:outline-muted-gold">
            <ShoppingBag className="h-4 w-4" />
            Add to cart
          </button>
        ) : (
          <a href={quoteHref ?? "#"}
             className="flex-1 flex items-center justify-center py-2.5 border border-obsidian bg-obsidian text-md font-semibold text-white rounded-[3px] hover:bg-muted-gold">
            Request Quote
          </a>
        )}
      </div>
      {volumePricing ? <div className="mt-4" data-testid="pdp-volume-under-atc">{volumePricing}</div> : null}
    </div>
  );

  /* ------------------------------------------------- guided column */
  const glassLabel = glassOptions?.find((g) => g.active)?.label ?? GLASS_PRESETS[glass]?.label ?? glass;
  const finishLabel = activeCapOption ?? capOptions?.[0] ?? null;
  const resolvedSku = websiteSku ?? skuLabel ?? null;
  const copySku = () => {
    if (!resolvedSku) return;
    try { void navigator.clipboard.writeText(resolvedSku); setSkuCopied(true); setTimeout(() => setSkuCopied(false), 1400); } catch {}
  };

  /* 1. Glass / Body Finish — the colourways this family sells, as cards */
  const isMetalAtomizer = /atomizer/i.test(groupTitle);
  const bodyFinishLabel = isMetalAtomizer ? "Body Finish" : "Glass Finish";
  const glassStep = isBottle && (glassOptions?.length ?? 0) > 0 ? (
    <div>
      <p className="mb-3 flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-label text-slate">
        1. {bodyFinishLabel}
        <span className="normal-case tracking-normal text-caption text-obsidian ml-0.5">· {glassLabel}</span>
      </p>
      <div className="grid grid-cols-4 gap-2 lg:grid-cols-[repeat(auto-fill,minmax(56px,72px))]">
        {(glassOptions ?? []).map((g) => {
          const on = g.active;
          const swatch = glassSwatchImage(g.id) ?? glassSwatchImage(g.label) ?? g.imageUrl;
          return (
            <button key={g.id} type="button" aria-pressed={on}
               onClick={() => {
                 if (g.href && g.href !== "#") onProductUrlChange?.(g.href, "glass");
               }}
               className={`group relative block w-full rounded-[2px] bg-white text-center transition-colors duration-200
                           ${on ? "border-[1.5px] border-obsidian" : "border border-champagne hover:border-muted-gold"}`}>
              <span className="relative block aspect-square overflow-hidden rounded-t-[2px]"
                    style={{ background: GLASS_TILE[g.id] ?? "#e9edeb" }}>
                {swatch ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={displayImageUrl(swatch, 256)} alt={g.label} decoding="async" loading="eager" className="absolute inset-0 h-full w-full object-cover" />
                ) : (
                  <span className="absolute inset-0 flex items-center justify-center">
                    <BottleGlyph className="h-8 w-8 text-obsidian/25" />
                  </span>
                )}
              </span>
              <span className={`block px-1 py-2 text-spec leading-tight ${on ? "font-semibold text-obsidian" : "text-slate"}`}>
                {g.label}
              </span>
              {on && (
                <span className="absolute -top-2 -right-2 flex h-5 w-5 items-center justify-center rounded-full bg-obsidian">
                  <Check className="h-2.5 w-2.5 text-white" weight="bold" />
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  ) : null;

  /* Your Configuration — the spec card with the resolved SKU */
  const configRows: Array<[string, string]> = isBottle ? [
      ["Family", groupTitle],
      [bodyFinishLabel, glassLabel],
      ...(neckSize ? [["Neck Finish", neckSize] as [string, string]] : []),
      ["Closure", activeMeta?.name ?? "Bottle only"],
      ...(finishLabel ? [["Closure Finish", finishLabel] as [string, string]] : []),
      ...(canCap ? [["View", withCap ? "Cap on" : "Cap off"] as [string, string]] : []),
    ] : [
      ["Product Type", groupTitle],
      ...(finishLabel ? [[productPresentation?.optionLabel ?? "Product Option", finishLabel] as [string, string]] : []),
    ];
  const configCard = (
    <div className="border border-champagne/50 bg-linen p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-2xs font-semibold uppercase tracking-label text-slate">Your Configuration</span>
        <span className={`flex items-center gap-1.5 text-spec font-medium ${inStock ? "text-obsidian" : "text-amber-700"}`}>
          {inStock ? "Available to order" : "Confirm availability"}
          <span className={`inline-block h-[7px] w-[7px] rounded-full ${inStock ? "bg-[#2F7D5B]" : "bg-amber-500"}`} />
        </span>
      </div>
      <div className="flex flex-col">
        {configRows.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3 border-b border-champagne/35 py-1.5 text-sm">
            <span className="text-slate">{k}</span>
            <span className="text-right font-medium tabular-nums text-obsidian">{v}</span>
          </div>
        ))}
      </div>
      {resolvedSku && (
        <div className="mt-4">
          <button type="button" onClick={copySku}
                  className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-label text-slate hover:text-gold-dim">
            Resolved SKU <Copy className="h-3.5 w-3.5" />
            {skuCopied && <span className="normal-case tracking-normal text-caption text-gold-dim">copied</span>}
          </button>
          <p className="mt-1 font-serif text-lg tracking-[.01em] tabular-nums text-obsidian">{resolvedSku}</p>
        </div>
      )}
    </div>
  );

  /* ------------------------------------------------------- step panel */
  const rollerStep = activeBase === "roller" ? (
    <div className="mt-5 pt-4 border-t border-champagne/50">
      <p className="text-2xs font-semibold uppercase tracking-label">
        <span className="text-slate">Roller ball</span>
        <span className="text-slate"> · </span>
        <span className="text-obsidian normal-case tracking-normal text-caption">
          {rollerVariant === "metal" ? "Stainless steel" : "Plastic"}
        </span>
      </p>
      <div className="grid grid-cols-2 gap-2.5 mt-2.5 max-w-xs">
        {([["metal", "Stainless steel", "Smooth, cooling glide"],
           ["plastic", "Plastic", "Lighter, lower cost"]] as const).map(
          ([id, label, note]) => (
            <button key={id} type="button" onClick={() => setRollerVariant(id)}
                    aria-pressed={rollerVariant === id}
                    disabled={!rollerOffered(id)}
                    title={rollerOffered(id) ? undefined : "Not offered for this bottle"}
                    className={`rounded-[3px] px-3 py-2 text-left transition-colors
                                duration-200 disabled:cursor-not-allowed disabled:opacity-40 ${rollerVariant === id
                                  ? "border-[1.5px] border-obsidian bg-white"
                                  : "border border-champagne hover:border-muted-gold"}`}>
              <span className="block text-spec font-semibold text-obsidian">{label}</span>
              <span className="block text-2xs text-slate mt-0.5">{note}</span>
            </button>
          ))}
      </div>
    </div>
  ) : null;

  const closureStepNumber = (glassStep ? 1 : 0) + (rollerStep ? 1 : 0) + 1;

  const stepPanel = (
    <div className="min-w-0">
      {identity}
      {specStrip}
      {priceBlock}
      {glassStep ? <div className="mt-5">{glassStep}</div> : null}
      {rollerStep}
      <div className="mt-5 pt-4 border-t border-champagne/50">
        {finishRow(false, isBottle ? `${closureStepNumber}. Closure Finish` : productPresentation?.optionLabel ?? "Product Option")}
      </div>
      <div className="focused-pdp-cta-cluster mt-5" data-pdp-cta-cluster="above-fold">
        {ctaStack}
      </div>
      <div className="mt-5">{configCard}</div>
      <div className="mt-4 flex justify-between text-caption text-slate">
        <span>Secure checkout</span><span>30-day returns</span>
      </div>
    </div>
  );

  /* --------------------------------------------------------- mobile */
  const mobile = (
    <div className="lg:hidden">
      <div className="px-4 pb-3.5">
        {identity}
        <p className="mt-2 flex gap-2 text-caption text-slate tabular-nums">
          {neckSize && <span>{neckSize} Neck</span>}
          {neckSize && capacityText && <span className="text-muted-gold">·</span>}
          {capacityText && <span>{capacityText}</span>}
        </p>
      </div>
      <div className="mx-4 relative aspect-[4/5] overflow-hidden border border-champagne/50 bg-travertine">
        {stage}
      </div>
      {stageToggle ? <div className="mx-4 border-t-0">{stageToggle}</div> : null}

      {/* 1. glass */}
      {glassStep && <div className="mt-7 px-4">{glassStep}</div>}

      {/* 2. finish */}
      <div className="mt-7 px-4">{finishRow(true)}</div>

      {/* the configuration, resolved */}
      <div className="mt-8 px-4">{configCard}</div>
      {/* Grace hook */}
      {onAskGrace && (
        <p className="mt-6 px-4 flex items-center gap-2 text-sm text-slate">
          <ChatCircle className="h-4 w-4" />
          {graceCopy("needHelpChoosing")}{" "}
          <button type="button" onClick={onAskGrace}
                  className="text-gold-dim underline underline-offset-2">
            {graceCopy("ask")}
          </button>
        </p>
      )}

      {/* No sticky bar of its own: the site already fixes a buy bar and the
          bottom navigation to the viewport on mobile, and a third layer sat
          on top of both (seen 2 Sep). The spacer keeps the last step clear
          of them. */}
      <div className="h-24" />
    </div>
  );
  void mobile;

  return (
    <section className="w-full">
      <FocusedPdpLayout
        className="px-4 sm:px-0"
        stage={(
          <div className="relative h-full w-full border border-champagne/50 bg-travertine">
            {stage}
            <div className="absolute inset-x-[-1px] top-full">{stageToggle}</div>
          </div>
        )}
        purchase={stepPanel}
      />
    </section>
  );
}

function DimensionRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-5 border-t border-champagne/50 py-3 text-sm">
      <dt className="text-slate">{label}</dt>
      <dd className="font-semibold tabular-nums text-obsidian">{value}</dd>
    </div>
  );
}

/* ---------------------------------------------------- SwatchRow (seam) */
function SwatchRow({ eyebrow, options, names, value, onChange, mats }: {
  eyebrow: string;
  options: string[];
  names: Record<string, string>;
  value: string;
  onChange: (id: string) => void;
  mats: Record<string, SwatchableMaterial> | null;
}) {
  if (!options.length) return null;
  return (
    <div>
      <p className="text-2xs font-semibold uppercase tracking-label">
        <span className="text-slate">{eyebrow}</span>
        <span className="text-slate"> · </span>
        <span className="text-obsidian normal-case tracking-normal text-caption">
          {names[value] ?? value}
        </span>
      </p>
      <div className="flex items-center gap-3 flex-wrap mt-2.5">
        {options.map((id) => (
          <button key={id} type="button" onClick={() => onChange(id)}
                  aria-label={names[id] ?? id} aria-pressed={value === id}
                  title={names[id] ?? id}
                  className={`h-8 w-8 rounded-full transition-all duration-200
                              focus-visible:outline-2 focus-visible:outline-offset-2
                              focus-visible:outline-muted-gold
                              ${value === id
                                ? "outline outline-2 outline-offset-2 outline-obsidian"
                                : "ring-1 ring-champagne hover:ring-ash"}`}
                  style={{ background: swatchFor(mats, id) }} />
        ))}
      </div>
    </div>
  );
}
