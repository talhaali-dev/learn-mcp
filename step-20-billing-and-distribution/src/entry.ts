import { z } from "zod";

// Initialize Zod before loading the MCP SDK. Better Auth introduces a bundle
// cycle that otherwise leaves Zod's lazy schema constructor uninitialized.
z.string();

const { default: worker } = await import("./index");
export { CompanyUsage } from './company-usage';
export { UserState } from "./user-state";
export { SalesReportWorkflow } from "./reports";

export default worker;
