import { notFound } from 'next/navigation';

import { DevBusinessOnboardingClient } from './client';

export default function DevBusinessOnboardingPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return <DevBusinessOnboardingClient />;
}
