interface InventoryBindings {
  BETTER_AUTH_SECRET: string;
  NEON_URL?: string;
  HYPERDRIVE?: Hyperdrive;
}

interface Env extends InventoryBindings {}

declare namespace Cloudflare {
  interface Env extends InventoryBindings {}
}

interface InventoryBindings {
  CONFIRMATION_SECRET?: string;
}

interface InventoryBindings {
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_PRO_PRICE?: string;
  STRIPE_TEAM_PRICE?: string;
}
