interface Env {
  BETTER_AUTH_SECRET: string;
  PUBLIC_URL: string;
  NEON_URL?: string;
  HYPERDRIVE?: Hyperdrive;
}

declare namespace Cloudflare {
  interface Env {
    BETTER_AUTH_SECRET: string;
    NEON_URL?: string;
    HYPERDRIVE?: Hyperdrive;
  }
}
