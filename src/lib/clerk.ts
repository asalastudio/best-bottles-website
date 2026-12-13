const CLERK_FLAG = process.env.NEXT_PUBLIC_CLERK_ENABLED === "true";
const CLERK_PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.trim() ?? "";
const IS_CLERK_DEV_KEY = CLERK_PUBLISHABLE_KEY.startsWith("pk_test_");
const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? "").trim().toLowerCase();
const IS_LIVE_BESTBOTTLES_DOMAIN = /(?:^|\/\/)(?:www\.)?bestbottles\.com(?:\/|$|:)/.test(SITE_URL);

/**
 * Clerk is active on staging/preview (.vercel.app) whenever NEXT_PUBLIC_CLERK_ENABLED=true
 * and a publishable key is configured. Once NEXT_PUBLIC_SITE_URL is flipped to bestbottles.com
 * at DNS cutover, dev keys (`pk_test_...`) are blocked until production keys (`pk_live_...`) are set.
 */
export const CLERK_ENABLED =
    CLERK_FLAG && Boolean(CLERK_PUBLISHABLE_KEY) && (!IS_LIVE_BESTBOTTLES_DOMAIN || !IS_CLERK_DEV_KEY);
