/**
 * Environment for the e2e tests, set before the app (and its data source) is
 * imported. They run against their own database, boa_e2e by default, which is
 * wiped at the start of every test file: never point E2E_DB_DATABASE at real data.
 */
process.env.DB_DATABASE = process.env.E2E_DB_DATABASE || 'boa_e2e';
process.env.DB_SYNCHRONIZE = 'false';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'e2e-secret';
process.env.ADMIN_EMAIL = 'admin@e2e.test';
process.env.ADMIN_PASSWORD = 'admin-e2e-pass';
process.env.ADMIN_NAME = 'E2E Admin';
// No SMTP: invitations hand their token back instead of emailing it
delete process.env.SMTP_HOST;
process.env.WEB_BASE_URL = 'http://web.e2e.test';
// Uploaded images go to a throwaway folder, not the repo's uploads/
process.env.UPLOAD_DIR = require('path').join(require('os').tmpdir(), 'boa-e2e-uploads');
