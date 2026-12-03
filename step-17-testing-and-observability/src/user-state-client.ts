import { tenantObjectName, type TenantContext } from './tenant';

export function userState(bindings: Env, principal: TenantContext) {
  return bindings.USER_STATE.get(bindings.USER_STATE.idFromName(tenantObjectName(principal)));
}
