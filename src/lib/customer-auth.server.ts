/**
 * Customer portal login lives in src/lib/portal/* (round 20).
 *
 * The two logins must never mix:
 *
 *   ADMIN                                              CUSTOMER PORTAL
 *   --------------------------------------------       ----------------------------------------------
 *   module   src/lib/admin-auth.server.ts               src/lib/portal/auth.server.ts
 *   where    the secret path in env ADMIN_PATH          public /portal
 *   cookie   rmg_admin  (Path=/<ADMIN_PATH>)            rmg_portal (Path=/portal)
 *   secret   ADMIN_SESSION_SECRET / ADMIN_PASSWORD      PORTAL_SESSION_SECRET (its own; never derived)
 *   users    one shared password (ADMIN_PASSWORD)       one customer record (email + optional phone),
 *                                                       passwordless 6-digit codes
 *   payload  k = "admin"                                k = "portal"
 *
 * A customer session is never accepted by an admin route and vice versa
 * (different cookie name, different secret, different payload `k`). /portal may
 * be linked from a customer's own site; the admin path never is.
 */
export const CUSTOMER_COOKIE = "rmg_portal";
export const CUSTOMER_LOGIN_PATH = "/portal";
export const CUSTOMER_ACCOUNT_PATH = "/portal";
