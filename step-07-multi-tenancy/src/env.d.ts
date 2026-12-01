interface Env {
  BETTER_AUTH_SECRET: string;
  PUBLIC_URL: string;
  NEON_URL?: string;
  HYPERDRIVE?: Hyperdrive;
  ENTERPRISE_HYPERDRIVE?: Hyperdrive;
  SETTINGS_KV: KVNamespace;
}

declare namespace Cloudflare {
  interface Env {
    BETTER_AUTH_SECRET: string;
    NEON_URL?: string;
    HYPERDRIVE?: Hyperdrive;
    ENTERPRISE_HYPERDRIVE?: Hyperdrive;
    SETTINGS_KV: KVNamespace;
  }
}
