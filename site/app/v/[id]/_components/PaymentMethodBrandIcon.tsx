'use client';

import { useState, type ReactNode } from 'react';

type PaymentMethodBrandIconProps = {
  src: string | null | undefined;
  alt?: string;
  className?: string;
  /** Shown when there is no brand mark or the image fails to load. */
  fallback: ReactNode;
};

/**
 * Tiny brand mark for payment methods. Lazy-decoded; falls back to Lucide
 * (or any node) if the asset 404s — so missing logos never break checkout.
 */
export function PaymentMethodBrandIcon({
  src,
  alt = '',
  className,
  fallback,
}: PaymentMethodBrandIconProps) {
  const [failed, setFailed] = useState(false);
  const trimmed = (src ?? '').trim();
  if (!trimmed || failed) return <>{fallback}</>;

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={trimmed}
      alt={alt}
      className={className}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      aria-hidden={alt ? undefined : true}
    />
  );
}
