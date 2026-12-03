interface Env {
  BETTER_AUTH_SECRET: string;
  CONFIRMATION_SECRET: string;
  PUBLIC_URL: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_PRO_PRICE?: string;
  STRIPE_TEAM_PRICE?: string;
  COMPANY_USAGE: DurableObjectNamespace<import('./company-usage').CompanyUsage>;
  NEON_URL?: string;
  ENTERPRISE_NEON_URL?: string;
  HYPERDRIVE?: Hyperdrive;
  ENTERPRISE_HYPERDRIVE?: Hyperdrive;
  SETTINGS_KV: KVNamespace;
  USER_STATE: DurableObjectNamespace<import('./user-state').UserState>;
  AI: Ai;
  ORDER_IMPORTS: Queue<import('./imports').ImportMessage>;
  EVENT_DELIVERY: Queue<import('./events').EventMessage>;
  SALES_REPORT: Workflow<import('./reports').ReportParams>;
  EMBEDDER_MODE?: string;
  POLICY_MIN_SIMILARITY?: string;
}

declare namespace Cloudflare {
  interface Env {
    BETTER_AUTH_SECRET: string;
    CONFIRMATION_SECRET: string;
    STRIPE_SECRET_KEY?: string;
    STRIPE_WEBHOOK_SECRET?: string;
    STRIPE_PRO_PRICE?: string;
    STRIPE_TEAM_PRICE?: string;
    COMPANY_USAGE: DurableObjectNamespace<import('./company-usage').CompanyUsage>;
    NEON_URL?: string;
    ENTERPRISE_NEON_URL?: string;
    HYPERDRIVE?: Hyperdrive;
    ENTERPRISE_HYPERDRIVE?: Hyperdrive;
    SETTINGS_KV: KVNamespace;
    USER_STATE: DurableObjectNamespace<import('./user-state').UserState>;
    AI: Ai;
  ORDER_IMPORTS: Queue<import('./imports').ImportMessage>;
  EVENT_DELIVERY: Queue<import('./events').EventMessage>;
  SALES_REPORT: Workflow<import('./reports').ReportParams>;
  EMBEDDER_MODE?: string;
  POLICY_MIN_SIMILARITY?: string;
  }
}
