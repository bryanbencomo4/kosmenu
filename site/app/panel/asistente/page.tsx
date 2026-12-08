import { AsistenteConfigClient } from './AsistenteConfigClient';

export const metadata = {
  title: 'Builder de bot | El Menú XFA',
  robots: { index: false, follow: false },
};

export default function PanelAsistentePage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <AsistenteConfigClient searchParamsPromise={searchParams} />;
}
