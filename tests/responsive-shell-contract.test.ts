import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");

describe("responsive shell contract", () => {
    it("keeps the compact navigation through 1279px so the expanded header fits at 1440px", () => {
        const navbar = read("src/components/Navbar.tsx");

        // Compact shell below 1280px: menu button, no desktop nav row, no region selector.
        expect(navbar).toContain('className="xl:hidden p-2');
        expect(navbar).toContain('className="hidden xl:flex xl:justify-self-start');
        expect(navbar).toContain('className="hidden xl:flex h-[40px]');
        // Expanded header from 1280px: three-column row (region · centred wordmark · utilities),
        // nav on its own row with spacing that opens up at 1536px, compact search field until then.
        expect(navbar).toContain("xl:grid xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] xl:h-[60px]");
        expect(navbar).toContain("gap-x-8 2xl:gap-x-12");
        expect(navbar).toContain("xl:w-[170px] 2xl:w-[270px]");
    });

    it("uses the typographic wordmark in the mobile menu instead of a missing image asset", () => {
        const navbar = read("src/components/Navbar.tsx");

        expect(navbar).toContain('data-testid="mobile-menu-wordmark"');
        expect(navbar).not.toContain('src="/assets/best-bottles-logo.png"');
    });

    it("has no app-style bottom tab bar; fixed bars still clear the home indicator through one variable", () => {
        // 2026-11-04 (Jordan): the mobile web follows e-commerce practice, with menu, search and cart in the header.
        const globals = read("src/app/globals.css");
        const providers = read("src/components/AppProviders.tsx");
        const cartDrawer = read("src/components/CartDrawer.tsx");
        const footer = read("src/components/Footer.tsx");

        expect(providers).not.toContain("<MobileTabBar");
        expect(globals).toContain("--mobile-tab-bar-height: 0px");
        expect(globals).toContain("--mobile-tab-bar-clearance:");
        expect(globals).toContain("padding-bottom: calc(var(--mobile-tab-bar-clearance) + 0.75rem)");
        expect(globals).toContain("@media (max-width: 1279px)");
        expect(cartDrawer).toContain("bottom-[var(--mobile-tab-bar-clearance)]");
        expect(cartDrawer).toContain("xl:bottom-0");
        expect(footer).toContain("pb-[calc(2rem+var(--mobile-tab-bar-clearance))] xl:pb-8");
    });

    it("keeps the Grace mobile action centered inside the tab bar", () => {
        const mobileTabs = read("src/components/mobile/MobileTabBar.tsx");
        const launcher = read("src/components/grace/GraceLauncher.tsx");
        const globals = read("src/app/globals.css");

        expect(mobileTabs).toContain("animate-grace-pulse-subtle");
        expect(mobileTabs).not.toContain("-mt-6");
        expect(mobileTabs).not.toContain("w-12 h-12");
        const launcherStyles = read("src/components/grace/GraceLauncher.module.css");
        expect(launcherStyles).toContain("@media (max-width: 1279px)");
        expect(launcherStyles).toContain("104px + env(safe-area-inset-bottom)");
        expect(launcher).toContain("data-grace-agentic");
        expect(globals).toContain("prefers-reduced-motion: reduce");
    });
});
