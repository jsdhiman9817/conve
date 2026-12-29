import type {
  AIProfile,
  APIConfigurationPublic,
  UserSettings,
} from "@/types/domain";

export interface BootstrapData {
  profiles: AIProfile[];
  configurations: APIConfigurationPublic[];
  settings: UserSettings;
}

const BOOTSTRAP_TTL_MS = 45_000;

let cachedBootstrap: { data: BootstrapData; expiresAt: number } | null = null;
let inflightBootstrap: Promise<BootstrapData> | null = null;

export function getCachedBootstrapSnapshot(): BootstrapData | null {
  if (!cachedBootstrap) return null;
  if (Date.now() > cachedBootstrap.expiresAt) return cachedBootstrap.data;
  return cachedBootstrap.data;
}

export function invalidateBootstrapCache() {
  cachedBootstrap = null;
}

export async function fetchBootstrapData(
  forceRefresh = false
): Promise<BootstrapData> {
  if (!forceRefresh && cachedBootstrap && Date.now() < cachedBootstrap.expiresAt) {
    return cachedBootstrap.data;
  }

  if (inflightBootstrap && !forceRefresh) {
    return inflightBootstrap;
  }

  inflightBootstrap = fetch("/api/bootstrap")
    .then(async (res) => {
      const json = (await res.json()) as BootstrapData & { error?: string };
      if (!res.ok) {
        throw new Error(json.error || "Failed to load workspace data.");
      }
      cachedBootstrap = {
        data: {
          profiles: json.profiles ?? [],
          configurations: json.configurations ?? [],
          settings: json.settings,
        },
        expiresAt: Date.now() + BOOTSTRAP_TTL_MS,
      };
      return cachedBootstrap.data;
    })
    .finally(() => {
      inflightBootstrap = null;
    });

  return inflightBootstrap;
}

export function prefetchBootstrap() {
  if (typeof window === "undefined") return;
  if (cachedBootstrap && Date.now() < cachedBootstrap.expiresAt) return;
  void fetchBootstrapData().catch(() => {});
}
