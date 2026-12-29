import { createHash } from "crypto";
import { createServerClient, type CookieOptions } from "@supabase/ssr";
import type { User } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { getSupabaseConfig, isSupabaseConfigured } from "./config";

const AUTH_CACHE_TTL_MS = 45_000;
const AUTH_CACHE_MAX_ENTRIES = 500;

const verifiedUserCache = new Map<
  string,
  { user: User; expiresAt: number }
>();

function pruneAuthCache() {
  if (verifiedUserCache.size <= AUTH_CACHE_MAX_ENTRIES) return;
  const now = Date.now();
  for (const [key, entry] of verifiedUserCache) {
    if (entry.expiresAt <= now || verifiedUserCache.size > AUTH_CACHE_MAX_ENTRIES) {
      verifiedUserCache.delete(key);
    }
  }
}

export async function createServerSupabaseClient(
  cookieStoreArg?: Awaited<ReturnType<typeof cookies>>
) {
  if (!isSupabaseConfigured()) {
    throw new Error(
      "Supabase environment variables are not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY."
    );
  }

  const cookieStore = cookieStoreArg ?? (await cookies());
  const { url, anonKey } = getSupabaseConfig();

  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(
        cookiesToSet: Array<{ name: string; value: string; options?: CookieOptions }>
      ) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options)
          );
        } catch {
          // Called from a Server Component where setting cookies is ignored
        }
      },
    },
  });
}

export async function getAuthenticatedContext() {
  if (!isSupabaseConfigured()) {
    return { supabase: null, user: null, configured: false as const };
  }

  const cookieStore = await cookies();
  const supabase = await createServerSupabaseClient(cookieStore);

  const authCookieSignature = cookieStore
    .getAll()
    .filter((c) => c.name.startsWith("sb-") && c.name.includes("auth-token"))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((c) => `${c.name}=${c.value}`)
    .join("&");

  const tokenHash = authCookieSignature
    ? createHash("sha256").update(authCookieSignature).digest("hex")
    : null;

  if (tokenHash) {
    const cached = verifiedUserCache.get(tokenHash);
    if (cached && cached.expiresAt > Date.now()) {
      return { supabase, user: cached.user, configured: true as const };
    }
    if (cached) {
      verifiedUserCache.delete(tokenHash);
    }
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user && tokenHash) {
    pruneAuthCache();
    verifiedUserCache.set(tokenHash, {
      user,
      expiresAt: Date.now() + AUTH_CACHE_TTL_MS,
    });
  }

  return { supabase, user, configured: true as const };
}
