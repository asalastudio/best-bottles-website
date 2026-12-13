"use client";

import { bostonDropperCutout } from "@/lib/products/boston-dropper-cutout";

import { plugMaskStyle } from "@/lib/products/sprayer-glass-transmission";

/**
 * The canvas: pick line and view switch, the cap rail, the stage with its
 * three views, and the glass lineup. One DOM for desktop and mobile; the
 * stylesheet's grid areas move the rail beside or under the stage.
 *
 * Imagery is kit layers only (bare body, fitment, cap as true-alpha layers on
 * the canvas). A SKU with no kit falls back to its catalogue photograph in
 * SIDECAR, and the other views are disabled with a tooltip.
 *
 * The magnifier (`stage-zoom.ts`): click the bottle or the lens button to zoom
 * 2.5x; the point under the pointer stays put, so moving it (or dragging a
 * finger) pans. Click again, press Escape or the button to zoom out.
 */
import { isTolaApplicator } from "@/lib/products/tola-applicator";
import { requiresAssembledClosure } from "@/lib/products/closure-presentation";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import styles from "./pdp.module.css";
import PdpKitPartImage from "./PdpKitPartImage";
import PdpKitStackImage from "./PdpKitStackImage";
import { displayImageUrl } from "@/lib/products/optimizable-image";
import { registeredImageSizes } from "@/lib/products/display-derivative";
import { markRegisterOptimizerUnavailable, registerImageSrc, registerImageSrcSet } from "@/lib/products/register-image";
import { getMaterialSwatchStyle } from "@/lib/products/material-swatches";
import { glassSwatchImage } from "@/lib/products/glass-swatches";
import type { Callout } from "@/lib/products/pdp-redesign/model";
import { DEFAULT_ZOOM_ORIGIN, STAGE_ZOOM, STAGE_ZOOM_TAP_SLOP_PX, zoomOriginAt, type ZoomOrigin } from "@/lib/products/pdp-redesign/stage-zoom";
import {
    STAGE_VIEWS,
    bodyPart,
    closureParts,
    stageLayout,
    type GlassFrame,
    type KitLike,
    type StageContext,
    type StageView,
} from "@/lib/products/pdp-redesign/stage";

export type CapRailItem = {
    id: string;
    name: string;
    swatchName: string;
    kit: KitLike | null;
    imageUrl?: string;
    unavailable: boolean;
};

export type GlassLineupItem = {
    slug: string;
    label: string;
    active: boolean;
    kit: KitLike | null;
    imageUrl?: string;
    /** Nothing of this glass is in stock or sellable online. */
    unavailable?: boolean;
};

export type PdpStageProps = {
    pickLine: string;
    finishKind?: "cap" | "glass" | "plug";
    view: StageView;
    availableViews: StageView[];
    onViewChange: (view: StageView) => void;
    kit: KitLike | null;
    context: StageContext;
    /** The kit's frame on this page (`glassFrame`): every SKU of the glass shares it in CAP ON and SIDECAR. */
    glassFrame?: GlassFrame | null;
    fallbackImageUrls: string[];
    fallbackBodyImageUrl: string | null;
    fallbackAlt: string;
    callouts: Callout[];
    caps: CapRailItem[];
    activeCapId: string | null;
    onCapPick: (id: string) => void;
    glasses: GlassLineupItem[];
    onGlassPick: (slug: string) => void;
    activeCapName: string | null;
    activeGlassLabel: string;
};

/** Two callout labels need this much of the stage's height between their anchors (a three-line label is ~48 px in a ~560 px stage, plus breathing room). */
const CALLOUT_MIN_GAP_PCT = 10;

/**
 * A canvas percentage as a length inside the stage box. The 10:11 canvas is
 * centred in the fluid stage (`.stage` defines --pdp-canvas-*), so a callout
 * placed in stage percentages drifts off its part as the stage widens.
 */
const canvasX = (pct: number) => `calc(var(--pdp-canvas-x) + var(--pdp-canvas-w) * ${pct / 100})`;
const canvasY = (pct: number) => `calc(var(--pdp-canvas-y) + var(--pdp-canvas-h) * ${pct / 100})`;

/** The mobile layout (option 4a) applies below 900px; thumbnails shrink with it. */
export function useIsPdpMobile(): boolean {
    const [mobile, setMobile] = useState(false);
    useEffect(() => {
        const media = window.matchMedia("(max-width: 899px)");
        const update = () => setMobile(media.matches);
        update();
        media.addEventListener("change", update);
        return () => media.removeEventListener("change", update);
    }, []);
    return mobile;
}

export default function PdpStage({
    pickLine, finishKind = "cap", view, availableViews, onViewChange, kit, context, glassFrame = null, fallbackImageUrls, fallbackBodyImageUrl, fallbackAlt, callouts,
    caps, activeCapId, onCapPick, glasses, onGlassPick, activeCapName, activeGlassLabel,
}: PdpStageProps) {
    const singleTola = isTolaApplicator(context.websiteSku);
    const swatchesOnly = requiresAssembledClosure(context.applicator, context.websiteSku)
        && availableViews.length === 1 && !singleTola && finishKind !== "glass";
    const layout = useMemo(() => stageLayout(kit, view, context, glassFrame ?? {}), [kit, view, context, glassFrame]);
    const railRef = useRef<HTMLDivElement>(null);
    // Register masters are served display-sized through the optimizer; when that
    // proxy cannot reach the Blob host (a local network quirk) the master is shown.
    const [rawUrls, setRawUrls] = useState<ReadonlySet<string>>(() => new Set());
    const showRaw = (url: string) => setRawUrls((current) => (current.has(url) ? current : new Set(current).add(url)));
    const [failedFallbackUrls, setFailedFallbackUrls] = useState<ReadonlySet<string>>(() => new Set());
    const fallbackImageUrl = fallbackImageUrls.find((url) => !failedFallbackUrls.has(url))
        ?? (fallbackBodyImageUrl && !failedFallbackUrls.has(fallbackBodyImageUrl) ? fallbackBodyImageUrl : null);
    const showingBareBody = Boolean(fallbackImageUrl && fallbackImageUrl === fallbackBodyImageUrl);
    const mobile = useIsPdpMobile();
    const capThumbHeight = mobile ? 42 : 48;
    // Every cap on the rail the same width, so their sides line up; heights follow each cap's true proportions.
    const capThumbWidth = mobile ? 30 : 36;
    const glassThumbHeight = mobile ? 60 : 96;

    // Mobile strip: keep the selected cap in view on load and on change.
    useEffect(() => {
        const rail = railRef.current;
        if (!rail || !activeCapId) return;
        // Cap ids are slugs ([a-z0-9-]); a quote is the only character that could break the selector.
        const button = rail.querySelector<HTMLButtonElement>(`[data-cap-id="${activeCapId.replace(/"/g, "")}"]`);
        if (!button || typeof button.scrollIntoView !== "function") return;
        if (rail.scrollWidth > rail.clientWidth) {
            button.scrollIntoView({ block: "nearest", inline: "center", behavior: "auto" });
        }
    }, [activeCapId]);

    // ── the magnifier
    // A zoom belongs to the view it was made in: switching views drops it.
    const [zoomState, setZoomState] = useState<{ origin: ZoomOrigin; view: StageView } | null>(null);
    const zoom = zoomState && zoomState.view === view ? zoomState.origin : null;
    const setZoom = (origin: ZoomOrigin | null) => setZoomState(origin ? { origin, view } : null);
    const pressRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
    const zoomable = Boolean(layout || fallbackImageUrl);
    useEffect(() => {
        if (!zoom) return;
        const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setZoomState(null); };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [zoom]);
    const originAt = (event: ReactPointerEvent<HTMLDivElement>) => zoomOriginAt(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect());
    const onStagePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
        pressRef.current = { x: event.clientX, y: event.clientY, moved: false };
    };
    const onStagePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
        const press = pressRef.current;
        if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > STAGE_ZOOM_TAP_SLOP_PX) press.moved = true;
        if (zoom) setZoom(originAt(event));
    };
    const onStagePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
        const press = pressRef.current;
        pressRef.current = null;
        if (!zoomable || event.button > 0 || (press && press.moved)) return;
        if ((event.target as HTMLElement).closest("button")) return;
        setZoom(zoom ? null : originAt(event));
    };

    const showCallouts = Boolean(layout?.grid) && callouts.length > 0 && !zoom;
    const calloutRows = useMemo(() => {
        if (!layout) return [];
        const smallSprayer = ["GBSpry3mlClBlk", "GBSpry3mlClWht", "GBSpry4mlClBlk", "GBSpry4mlClWh"].includes(context.websiteSku ?? "");
        const clearOvercap = smallSprayer || layout.parts.some(part => part.slot === "overcap" && (part.url.includes("cylinder-9ml-clear-overcap-") || part.url.includes("small-sprayers-2026-10-31/overcap-12mm.png")));
        const rows = callouts.map((callout) => ({
            callout: clearOvercap && callout.key === "cap"
                ? { ...callout, title: "OVERCAP", line1: "Clear", line2: "Included protective cover" }
                : callout.key === "neck" && smallSprayer
                    ? { ...callout, title: "NECK FINISH" } : callout,
            anchor: layout.anchors[callout.key] ?? null, shiftPct: 0,
        }));
        // Labels read top to bottom. When two anchors sit closer than a label is
        // tall (the roller insert seats right at the neck), the lower label steps
        // down and its leader jogs; the dot stays on the part.
        let floor = Number.NEGATIVE_INFINITY;
        for (const row of rows.filter((entry) => entry.anchor).sort((a, b) => a.anchor!.yPct - b.anchor!.yPct)) {
            const y = Math.max(row.anchor!.yPct, floor);
            row.shiftPct = y - row.anchor!.yPct;
            floor = y + (mobile && context.applicator === "Reducer" ? 18 : CALLOUT_MIN_GAP_PCT);
        }
        return rows;
    }, [callouts, layout, mobile, context.applicator, context.websiteSku]);

    return (
        <section id="product-canvas" className={styles.canvas} aria-label="Product canvas" data-testid="pdp-canvas"
            style={singleTola ? { width: "100%", minWidth: 0, gridTemplateColumns: "minmax(0, 1fr)", gridTemplateAreas: '"head" "stage" "lineup"' } : finishKind === "glass" ? { width: "100%", minWidth: 0 } : undefined}>
            <div className={styles.canvasHead}>
                <span className={styles.pickLine} data-testid="pdp-pick-line">{pickLine}</span>
                {!swatchesOnly && <div className={styles.viewSwitch} role="group" aria-label="View">
                    {STAGE_VIEWS.filter(option => (!singleTola && finishKind !== "glass") || availableViews.includes(option.id)).map((option) => {
                        const enabled = availableViews.includes(option.id);
                        return (
                            <button
                                key={option.id}
                                type="button"
                                className={styles.viewButton}
                                aria-pressed={view === option.id}
                                disabled={!enabled}
                                title={enabled ? undefined : "Layered view not yet available"}
                                onClick={() => onViewChange(option.id)}
                                data-testid={`pdp-view-${option.id}`}
                            >
                                {singleTola ? "ASSEMBLED" : finishKind === "glass" ? "STOPPER ON" : option.id === "sidecar" && context.applicator === "Reducer" ? "CAP OFF" : option.label}
                            </button>
                        );
                    })}
                </div>}
            </div>

            {!singleTola && <div className={styles.rail} role="group" aria-label={finishKind === "glass" ? "Glass colors" : finishKind === "plug" ? "Plugs" : "Caps"} data-testid="pdp-cap-rail">
                <span className={styles.railLabel}>
                    <span className={styles.railLabelDesktop}>{finishKind === "glass" ? "GLASS" : finishKind === "plug" ? "PLUGS" : "CAPS"} {caps.length}</span>
                    {activeCapName ? <span className={styles.railLabelMobile}>{finishKind === "glass" ? "GLASS" : finishKind === "plug" ? "PLUG" : "CAP"} · {activeCapName}</span> : null}
                </span>
                <div className={styles.railTrack} ref={railRef}>
                {caps.map((cap) => {
                    const body = finishKind === "glass" ? bodyPart(cap.kit) : null;
                    const parts = body ? [body] : closureParts(cap.kit);
                    const isPalePlug = finishKind === "plug" && /white/i.test(cap.name);
                    return (
                        <button
                            key={cap.id}
                            type="button"
                            className={styles.railButton}
                            style={isPalePlug ? { backgroundColor: "#e8e3da" } : undefined}
                            aria-pressed={cap.id === activeCapId}
                            aria-label={cap.name + (finishKind === "glass" ? " glass" : finishKind === "plug" ? " plug" : " cap")}
                            title={cap.name}
                            data-cap-id={cap.id}
                            data-unavailable={cap.unavailable ? "true" : undefined}
                            onClick={() => onCapPick(cap.id)}
                        >
                            {cap.imageUrl
                                // eslint-disable-next-line @next/next/no-img-element
                                ? <img src={registerImageSrc(cap.imageUrl, 128)} alt="" width={capThumbWidth} height={capThumbHeight}
                                    style={{ objectFit: "contain", width: capThumbWidth, height: capThumbHeight }} draggable={false} />
                                : finishKind !== "glass" && cap.kit?.capCloseUp
                                // eslint-disable-next-line @next/next/no-img-element
                                ? <img src={registerImageSrc(cap.kit.capCloseUp.url, 128)} alt="" width={capThumbWidth} height={capThumbHeight}
                                    style={{ objectFit: "contain", width: capThumbWidth, height: capThumbHeight }} draggable={false} />
                                : parts.length && cap.kit
                                ? <PdpKitStackImage parts={parts} canvas={cap.kit.canvas} height={capThumbHeight} fit={{ width: capThumbWidth }} />
                                : <span className={styles.railSwatch} style={getMaterialSwatchStyle(cap.swatchName, {})} aria-hidden />}
                        </button>
                    );
                })}
                </div>
            </div>}

            <div
                className={styles.stage}
                data-testid="pdp-stage"
                data-view={view}
                data-layered={layout && !singleTola ? "true" : "false"}
                data-source={layout ? (singleTola ? "photo" : kit?.register ? "register" : "kit") : fallbackImageUrl ? (showingBareBody ? "body" : "photo") : "none"}
                data-studio={layout?.backdrop ? "true" : undefined}
                data-family={kit?.familyId}
                data-zoomable={zoomable ? "true" : undefined}
                data-zoomed={zoom ? "true" : undefined}
                style={{ ...(layout?.backdrop ? { backgroundColor: layout.backdrop.wall } : {}), mixBlendMode: singleTola ? "multiply" : undefined, touchAction: zoom ? "none" : undefined }}
                onPointerDown={onStagePointerDown}
                onPointerMove={onStagePointerMove}
                onPointerUp={onStagePointerUp}
                onPointerCancel={() => { pressRef.current = null; }}
            >
                <div className={styles.stageGrid} data-on={layout?.grid ? "true" : "false"} aria-hidden />
                <div className={styles.stageBaseline} data-on={layout ? (layout.baseline && layout.baselinePct === undefined ? "true" : "false") : "true"} aria-hidden />
                <div
                    className={styles.stageZoom}
                    data-testid="pdp-stage-zoom"
                    style={zoom ? { transform: `scale(${STAGE_ZOOM})`, transformOrigin: `${zoom.xPct}% ${zoom.yPct}%` } : undefined}
                >
                {layout ? (
                    <div className={styles.stageCanvasHost} role="img" aria-label={fallbackAlt}>
                        <div className={styles.stageCanvas}>
                            {layout.baselinePct !== undefined ? (
                                <div className={styles.stageBaseline} data-testid="pdp-glass-baseline"
                                    data-on={layout.baseline ? "true" : "false"}
                                    style={{ top: `${layout.baselinePct}%`, bottom: "auto" }} aria-hidden />
                            ) : null}
                            <div className={styles.stageFrame} style={{ transform: layout.frameCss }}>
                                {layout.backdrop ? (
                                    // The body's studio: wall, floor and contact shadow, pinned to the kit's baseline.
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img
                                        src={layout.backdrop.url}
                                        alt=""
                                        draggable={false}
                                        decoding="async"
                                        loading="eager"
                                        className={styles.stageBackdrop}
                                        style={{
                                            left: `${layout.backdrop.box.leftPct}%`, top: `${layout.backdrop.box.topPct}%`,
                                            width: `${layout.backdrop.box.widthPct}%`, height: `${layout.backdrop.box.heightPct}%`,
                                        }}
                                    />
                                ) : null}
                                {layout.floorShadows.map((shadow) => (
                                    <span
                                        key={shadow.key}
                                        className={styles.stageFloorShadow}
                                        style={{ left: `${shadow.leftPct}%`, top: `${shadow.topPct}%`, width: `${shadow.widthPct}%`, height: `${shadow.heightPct}%` }}
                                        aria-hidden
                                    />
                                ))}
                                {layout.parts.map((part) => part.box ? (
                                    // A register part: a native cut-out standing in its box on the canvas. The
                                    // canvas-sized wrapper carries the view offset so the percentages stay the canvas's.
                                    <span
                                        key={part.key}
                                        className={styles.stagePart}
                                        data-slot={part.slot}
                                        style={{ transform: `translate(${part.dxPct}%, ${part.dyPct}%)`, zIndex: part.zIndex, mixBlendMode: part.blendMode }}
                                    >
                                        {/* eslint-disable-next-line @next/next/no-img-element */}
                                        <img
                                            src={rawUrls.has(part.url) ? part.url : registerImageSrc(part.url, 640)}
                                            srcSet={rawUrls.has(part.url) ? undefined : registerImageSrcSet(part.url)}
                                            sizes={registeredImageSizes(part.box.widthPct, layout.frame.scale, zoom ? STAGE_ZOOM : 1)}
                                            alt=""
                                            draggable={false}
                                            decoding="async"
                                            loading="eager"
                                            // Only the body is the LCP candidate; omit fetchPriority on closures to use normal browser heuristics.
                                            fetchPriority={part.slot === "body" ? "high" : undefined}
                                            onError={() => { if (markRegisterOptimizerUnavailable(part.url)) showRaw(part.url); }}
                                            style={{
                                                position: "absolute", display: "block", maxWidth: "none", opacity: part.opacity,
                                                ...plugMaskStyle(part.maskImage),
                                                left: `${part.box.leftPct}%`, top: `${part.box.topPct}%`,
                                                width: `${part.box.widthPct}%`, height: `${part.box.heightPct}%`,
                                                ...(part.clipBottomPct ? { clipPath: `inset(0 0 ${part.clipBottomPct}% 0)` } : {}),
                                            }}
                                        />
                                    </span>
                                ) : (
                                    // Kit layers stay plain <img>: their pixel canvas and alpha must not change.
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img
                                        key={part.key}
                                        src={displayImageUrl(part.url)}
                                        // Canvas-sized layer: same derivative set as the register parts, sized to the full canvas.
                                        srcSet={registerImageSrcSet(part.url)}
                                        sizes={registeredImageSizes(100, layout.frame.scale, zoom ? STAGE_ZOOM : 1)}
                                        alt=""
                                        draggable={false}
                                        decoding="async"
                                        loading="eager"
                                        fetchPriority={part.slot === "body" ? "high" : undefined}
                                        className={styles.stagePart}
                                        data-slot={part.slot}
                                        style={{ transform: `translate(${part.dxPct}%, ${part.dyPct}%)`, zIndex: part.zIndex, mixBlendMode: part.blendMode, clipPath: bostonDropperCutout(part.url) }}
                                    />
                                ))}
                            </div>
                        </div>
                    </div>
                ) : fallbackImageUrl ? (
                    <div className={styles.stageFallback}>
                        {/* Kit layers and plates stay plain <img>: their pixel canvas and alpha must not change. */}
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                            src={rawUrls.has(fallbackImageUrl) ? fallbackImageUrl : displayImageUrl(fallbackImageUrl)}
                            alt={showingBareBody ? `${fallbackAlt}, uncapped bottle` : fallbackAlt}
                            decoding="async"
                            loading="eager"
                            fetchPriority="high"
                            onError={() => {
                                if (!rawUrls.has(fallbackImageUrl) && markRegisterOptimizerUnavailable(fallbackImageUrl)) showRaw(fallbackImageUrl);
                                else setFailedFallbackUrls((current) => new Set(current).add(fallbackImageUrl));
                            }}
                        />
                        {showingBareBody && <span className={styles.bareBodyNote}>Uncapped bottle shown · assembled photo pending</span>}
                    </div>
                ) : (
                    <div className={styles.stageEmpty}>Photography coming soon</div>
                )}
                </div>

                {zoomable ? (
                    <button
                        type="button"
                        className={styles.zoomButton}
                        aria-pressed={Boolean(zoom)}
                        aria-label={zoom ? "Zoom out" : "Zoom in"}
                        title={zoom ? "Zoom out (Esc)" : "Zoom in: or click the bottle, then move to look around"}
                        onClick={() => setZoom(zoom ? null : DEFAULT_ZOOM_ORIGIN)}
                        data-testid="pdp-zoom"
                    >
                        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
                            <circle cx="10.5" cy="10.5" r="6.5" />
                            <path d="M15.3 15.3 20 20" />
                            <path d="M7.8 10.5h5.4" />
                            {zoom ? null : <path d="M10.5 7.8v5.4" />}
                        </svg>
                    </button>
                ) : null}

                <div className={styles.callouts} data-on={showCallouts ? "true" : "false"} aria-hidden={!showCallouts || mobile} data-testid="pdp-callouts">
                    {calloutRows.map(({ callout, anchor, shiftPct }) => {
                        if (!anchor) return null;
                        const rowStyle: CSSProperties = {
                            left: canvasX(anchor.xPct),
                            top: `calc(${canvasY(anchor.yPct + shiftPct)} - 8px)`,
                        };
                        return (
                            <div key={callout.key} className={styles.calloutGroup} data-callout={callout.key} data-shifted={shiftPct > 0 ? "true" : undefined}>
                                <span className={styles.calloutDot} style={{ left: canvasX(anchor.xPct), top: canvasY(anchor.yPct) }} />
                                {shiftPct > 0 ? <span className={styles.calloutJog} style={{ left: canvasX(anchor.xPct), top: canvasY(anchor.yPct), height: `calc(var(--pdp-canvas-h) * ${shiftPct / 100})` }} /> : null}
                                <div className={styles.callout} style={rowStyle}>
                                    <span className={styles.calloutLeader} />
                                    <span className={styles.calloutLabel} style={mobile && context.applicator === "Reducer" ? { flexShrink: 1, minWidth: 0, overflowWrap: "anywhere" } : undefined}>
                                        <b>{callout.title}</b>
                                        {callout.line1}
                                        {callout.line2 ? <><br />{callout.line2}</> : null}
                                    </span>
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>

            {layout?.grid && calloutRows.some(row => row.anchor) ? (
                <dl className={styles.mobileCallouts} data-testid="pdp-component-details">
                    {calloutRows.filter(row => row.anchor).map(({ callout }) => (
                        <div key={callout.key}>
                            <dt>{callout.title}</dt>
                            <dd>{callout.line1}{callout.line2 ? <><br />{callout.line2}</> : null}</dd>
                        </div>
                    ))}
                </dl>
            ) : null}

            {glasses.length > 0 && <div className={styles.lineup} data-testid="pdp-glass-lineup">
                <span className={styles.lineupLabel}>
                    <span className={styles.railLabelDesktop}>GLASS · {glasses.length}</span>
                    <span className={styles.railLabelMobile}>GLASS · {activeGlassLabel}</span>
                </span>
                <div className={styles.lineupGrid} role="group" aria-label="Glass">
                    {glasses.map((glass) => {
                        const body = bodyPart(glass.kit);
                        const swatch = glassSwatchImage(glass.label);
                        return (
                            <button
                                key={glass.slug}
                                type="button"
                                className={styles.glassButton}
                                aria-pressed={glass.active}
                                onClick={() => onGlassPick(glass.slug)}
                                data-glass-slug={glass.slug}
                                data-unavailable={glass.unavailable ? "true" : undefined}
                                title={glass.unavailable ? `${glass.label}: out of stock` : undefined}
                            >
                                {glass.imageUrl
                                    // eslint-disable-next-line @next/next/no-img-element
                                    ? <img src={registerImageSrc(glass.imageUrl, 128)} alt="" height={glassThumbHeight}
                                        style={{ objectFit: "contain", height: glassThumbHeight }} draggable={false} />
                                    : body && glass.kit
                                    ? <PdpKitPartImage part={body} canvas={glass.kit.canvas} height={glassThumbHeight} />
                                    // No photograph and no kit (a glass whose bottle is not shot yet, e.g. Frosted 28 ml on
                                    // 7 Nov 2026): a round material dot in a thumbnail-high slot. The bottle-shaped tile
                                    // filled with the frosted texture read as a metal part, not as glass.
                                    : <span className={styles.glassSwatchSlot} style={{ height: glassThumbHeight }} data-glass-fallback="swatch" aria-hidden>
                                        <span className={styles.glassTile} style={swatch ? { backgroundImage: `url(${swatch})`, backgroundSize: "cover" } : getMaterialSwatchStyle(glass.label, {})} />
                                    </span>}
                                <span className={styles.glassName}>{glass.label}</span>
                            </button>
                        );
                    })}
                </div>
            </div>}
        </section>
    );
}
