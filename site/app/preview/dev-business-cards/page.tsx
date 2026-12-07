import { notFound } from 'next/navigation';

import { DevBusinessCardsClient } from './client';

export default function DevBusinessCardsPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <DevBusinessCardsClient />;
}
