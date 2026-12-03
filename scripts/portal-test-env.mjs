/**
 * Isolated env for portal tests. Runs in the test process only.
 * Never used by the published app. Not a PREVIEW_MOCK flag.
 */
delete process.env.DATABASE_URL;
delete process.env.GROK_PROJECT_ID;
delete process.env.VERCEL;
process.env.PORTAL_TEST_STORE = "pglite";
process.env.PORTAL_SESSION_SECRET = "test-portal-session-secret-ok";
process.env.SITE_CRED_KEY = "test-site-cred-key-32ok!!";
