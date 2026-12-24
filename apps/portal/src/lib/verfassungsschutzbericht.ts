import report from '../../../../content/portal/verfassungsschutzbericht-2026.json' with { type: 'json' };
import { getPublicationsUrl, resolvePortalPath } from '@ostrecht/shared/lib/portal/routes.ts';

export { report };
export const reportUrl = getPublicationsUrl() + report.slug + '/';
export const reportPdf = resolvePortalPath(report.pdf);
