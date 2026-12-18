"use client";

import { Suspense, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { ClerkProvider,useAuth } from "@clerk/nextjs";
import ConvexClientProvider from "@/components/ConvexClientProvider";
import { CartProvider } from "@/components/CartProvider";
import { RegionProvider } from "@/components/RegionProvider";
import {
    SanityMegaMenuProvider,
    type MegaMenuPanelsData,
} from "@/components/SanityMegaMenuProvider";
import GraceProvider from "@/components/grace/GraceProviderShell";
import GraceLayoutShell from "@/components/grace/GraceLayoutShell";
import { AnalyticsProvider } from "@/components/AnalyticsProvider";
import { GoogleAnalytics } from "@/components/GoogleAnalytics";
import { CLERK_ENABLED } from "@/lib/clerk";
import { clerkAppearance } from "@/lib/clerkAppearance";

// The Grace drawer is only shown when a visitor opens it; keeping it out of the
// initial bundle reduces first-load JS and mobile TBT on every storefront page.
const GraceChatDrawerHost = dynamic(() => import("@/components/grace/GraceChatDrawerHost"), { ssr: false });

// megaMenuPanels is fetched in the Server Component root layout and passed
// down as a prop, because this file is a Client Component boundary and cannot
// render an async Server Component inside it (Next.js constraint).
type AppProvidersProps = {
    children: ReactNode;
    megaMenuPanels: MegaMenuPanelsData | null | undefined;
    initialMarketCode?: string | null;
};

function ScopedCart({children}:{children:ReactNode}){
    const {isLoaded,userId,orgId}=useAuth();
    const scope=!isLoaded?"bb-loading":userId?"bb-grace-cart-v2:"+userId+":"+(orgId??"personal"):"bb-grace-cart-v2";
    return <CartProvider key={scope} scope={scope}>{children}</CartProvider>;
}

function ProviderContent({
    children,
    withClerk,
    megaMenuPanels,
    initialMarketCode,
}: {
    children: ReactNode;
    withClerk: boolean;
    megaMenuPanels: MegaMenuPanelsData | null | undefined;
    initialMarketCode?: string | null;
}) {
    const Cart=withClerk?ScopedCart:CartProvider;
    return (
        <RegionProvider initialMarketCode={initialMarketCode}>
        <ConvexClientProvider withClerk={withClerk}>
            <Cart>
                <Suspense
                    fallback={
                        <div className="min-h-screen bg-bone flex items-center justify-center">
                            <div className="w-10 h-10 border-2 border-muted-gold/30 border-t-muted-gold rounded-full animate-spin" />
                        </div>
                    }
                >
                    <GraceProvider withClerk={withClerk}>
                        <GraceLayoutShell>
                            <SanityMegaMenuProvider initialData={megaMenuPanels}>
                                {children}
                            </SanityMegaMenuProvider>
                        </GraceLayoutShell>
                        <GraceChatDrawerHost />
                        {/* No floating Grace bubble (2026-11-04): Grace opens from the header, the phone menu and the product buy box. */}
                    </GraceProvider>
                </Suspense>
                <AnalyticsProvider withClerk={withClerk} />
                <GoogleAnalytics />
            </Cart>
        </ConvexClientProvider>
        </RegionProvider>
    );
}

export default function AppProviders({ children, megaMenuPanels, initialMarketCode }: AppProvidersProps) {
    // withClerk must be constant for the whole session. When it was derived
    // from the pathname, navigating between a non-Clerk page and a Clerk page
    // (e.g. expanding the Grace drawer into /grace-workspace) changed the
    // provider tree shape (ClerkProvider wrapper, ConvexProviderWithClerk,
    // GraceProviderWithClerk), so React remounted everything below — killing
    // the live Grace conversation and its message state mid-session.
    const withClerk = CLERK_ENABLED;

    if (withClerk) {
        return (
            // appearance is set here (not per-page) so every Clerk surface —
            // SignIn, SignUp, UserButton, UserProfile — renders in the Best
            // Bottles design rather than Clerk's default third-party card.
            <ClerkProvider appearance={clerkAppearance}>
                <ProviderContent withClerk={withClerk} megaMenuPanels={megaMenuPanels} initialMarketCode={initialMarketCode}>
                    {children}
                </ProviderContent>
            </ClerkProvider>
        );
    }

    return (
        <ProviderContent withClerk={false} megaMenuPanels={megaMenuPanels} initialMarketCode={initialMarketCode}>
            {children}
        </ProviderContent>
    );
}
