const CLERK_FLAG = process.env.NEXT_PUBLIC_CLERK_ENABLED === "true";
const CLERK_PUBLISHABLE_KEY = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.trim() ?? "";
const IS_CLERK_DEV_KEY = CLERK_PUBLISHABLE_KEY.startsWith("pk_test_");
const IS_VERCEL_PRODUCTION = process.env.NEXT_PUBLIC_VERCEL_ENV === "production";
const IS_PRODUCTION_BUILD =
    IS_VERCEL_PRODUCTION || (process.env.NEXT_PUBLIC_VERCEL_ENV == null && process.env.NODE_ENV === "production");

/**
 * Clerk stays off on public storefront builds until a production publishable key
 * (`pk_live_...`, custom domain `clerk.bestbottles.com`) is configured in Vercel.
 * Prevents loading `.clerk.accounts.dev` (~208 KB JS + third-party cookies) in production.
 */
export const CLERK_ENABLED =
    CLERK_FLAG && (!IS_PRODUCTION_BUILD || (Boolean(CLERK_PUBLISHABLE_KEY) && !IS_CLERK_DEV_KEY));
