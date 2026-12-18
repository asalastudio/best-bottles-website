"use client";

import { useState } from "react";
import Link from "next/link";
import { PageHeader } from "@/components/portal/ui";

export default function PortalTools() {
    const [capacity, setCapacity] = useState(30);
    const [labelH, setLabelH] = useState(55);

    const fillLine = (capacity * 0.88).toFixed(1);
    const headspace = (capacity * 0.12).toFixed(1);
    const [diameter, setDiameter] = useState("");
    const circumference = Number(diameter) * Math.PI;
    const labelCirc = Number.isFinite(circumference) && circumference > 0 ? `${circumference.toFixed(1)} mm` : "Enter diameter";
    const safeZone = labelH - 6;

    return (
        <div className="mx-auto max-w-[1200px] px-4 py-4 lg:px-6 lg:py-6">
            <PageHeader
                eyebrow="Tools"
                title="Packaging Tools"
                subtitle="Calculators for fill volume and label dimensions."
            />

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
                {/* Fill Volume */}
                <div className="bg-white rounded-lg border border-neutral-200">
                    <div className="px-5 py-3 border-b border-neutral-200">
                        <h2 className="font-sans text-[14px] font-semibold text-neutral-900">Fill Volume Calculator</h2>
                        <p className="font-sans text-[12px] text-neutral-400">Example with 12% headspace. Confirm the fill volume with a sample.</p>
                    </div>
                    <div className="px-5 py-4">
                        <label className="font-sans text-[12px] text-neutral-500 mb-2 block">
                            Bottle capacity <span className="font-medium text-neutral-900">{capacity}ml</span>
                        </label>
                        <input
                            aria-label="Bottle capacity in mL" type="range" min={5} max={120} value={capacity}
                            onChange={(e) => setCapacity(Number(e.target.value))}
                            className="w-full accent-neutral-900 mb-4"
                        />
                        <div className="grid grid-cols-2 gap-2">
                            {[
                                { label: "Example fill", value: `${fillLine}ml` },
                                { label: "Headspace", value: `${headspace}ml` },
                                { label: "Fill Level", value: "88%" },
                            ].map((r) => (
                                <div key={r.label} className="bg-neutral-50 rounded-md px-3.5 py-2.5 border border-neutral-100">
                                    <p className="font-sans text-[11px] text-neutral-400 mb-0.5">{r.label}</p>
                                    <p className="font-sans text-[15px] font-semibold text-neutral-900">{r.value}</p>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>

                {/* Label Dimension */}
                <div className="bg-white rounded-lg border border-neutral-200">
                    <div className="px-5 py-3 border-b border-neutral-200">
                        <h2 className="font-sans text-[14px] font-semibold text-neutral-900">Label Dimension Generator</h2>
                        <p className="font-sans text-[12px] text-neutral-400">For round bottles. Measure across the label area and allow for any gap or overlap.</p>
                    </div>
                    <div className="px-5 py-4">
                        <label className="font-sans text-[12px] text-neutral-500 mb-2 block">
                            Outside diameter (mm)
                            <input type="number" min="0" step="any" value={diameter}
                                onChange={(e) => setDiameter(e.target.value)}
                                className="mt-1 block w-full rounded border border-neutral-300 px-3 py-2 text-neutral-900" />
                        </label>
                        <label htmlFor="label-height" className="font-sans text-[12px] text-neutral-500 mb-2 block">
                            Label height <span className="font-medium text-neutral-900">{labelH}mm</span>
                        </label>
                        <input
                            id="label-height" type="range" min={20} max={100} value={labelH}
                            onChange={(e) => setLabelH(Number(e.target.value))}
                            className="w-full accent-neutral-900 mb-4"
                        />
                        <div className="grid grid-cols-2 gap-2 mb-4">
                            {[
                                { label: "Label Height", value: `${labelH}mm` },
                                { label: "Wrap Circumference", value: labelCirc },
                                { label: "Text height", value: `${safeZone}mm` },
                                { label: "Top and bottom inset", value: "3 mm each" },
                            ].map((r) => (
                                <div key={r.label} className="bg-neutral-50 rounded-md px-3.5 py-2.5 border border-neutral-100">
                                    <p className="font-sans text-[11px] text-neutral-400 mb-0.5">{r.label}</p>
                                    <p className="font-sans text-[15px] font-semibold text-neutral-900">{r.value}</p>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            </div>

            {/* Volume pricing intentionally absent.
                This card used to show a five-tier ladder of invented prices
                against one named SKU. Real tier pricing is per product and
                lives in Convex; the catalogue already renders it. A second,
                fabricated source of price would be worse than no calculator. */}
            <div className="bg-white rounded-lg border border-neutral-200 px-5 py-5">
                <h2 className="font-sans text-[14px] font-semibold text-neutral-900">Volume pricing</h2>
                <p className="font-sans text-[13px] text-neutral-500 mt-1.5 leading-relaxed max-w-[560px]">
                    Check the catalog for product prices and quantity breaks.
                </p>
                <Link
                    href="/portal/catalog"
                    className="mt-4 inline-flex items-center justify-center h-8 px-3 text-[13px] font-sans font-medium rounded-md border border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-50 transition-colors"
                >
                    Browse the catalogue
                </Link>
            </div>
        </div>
    );
}
