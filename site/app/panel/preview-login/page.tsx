import { PreviewLoginClient } from './PreviewLoginClient';

export const metadata = {
  title: 'Preview login | Panel',
  robots: { index: false, follow: false },
};

/**
 * Preview-Supabase only merchant login for local/tunnel QA.
 * Never used as production auth (that stays on app.elmenuxfa.com).
 */
export default function PanelPreviewLoginPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <PreviewLoginClient searchParamsPromise={searchParams} />;
}
