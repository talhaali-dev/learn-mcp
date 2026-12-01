interface Env {
  BETTER_AUTH_SECRET: string;
  PUBLIC_URL: string;
  NEON_URL?: string;
  HYPERDRIVE?: Hyperdrive;
  ENTERPRISE_HYPERDRIVE?: Hyperdrive;
  SETTINGS_KV: KVNamespace;
  AI: Ai;
  EMBEDDER_MODE?: string;
  POLICY_MIN_SIMILARITY?: string;
}

declare namespace Cloudflare {
  interface Env {
    BETTER_AUTH_SECRET: string;
    NEON_URL?: string;
    HYPERDRIVE?: Hyperdrive;
    ENTERPRISE_HYPERDRIVE?: Hyperdrive;
    SETTINGS_KV: KVNamespace;
  AI: Ai;
  EMBEDDER_MODE?: string;
  POLICY_MIN_SIMILARITY?: string;
  }
}
