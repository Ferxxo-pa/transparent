import React from 'react';

export const RefractedT: React.FC<{ size?: number; snap?: boolean }> = ({ size = 28, snap = false }) => (
  <svg
    className={snap ? 'refract-snap' : undefined}
    width={size}
    height={size}
    viewBox="0 0 32 32"
    fill="currentColor"
    aria-hidden="true"
  >
    <path d="M10 3H17V8H26V14H17V16L10 18V14H4V8H10Z" />
    <path className="refract-snap-lower" d="M13 20L20 18V22Q20 24 23 24H27V30H22Q13 30 13 22Z" />
  </svg>
);

export const TransparentLogo: React.FC<{ snap?: boolean }> = ({ snap = true }) => (
  <span className="brand-lockup">
    <RefractedT size={22} snap={snap} />
    <span>transparent</span>
  </span>
);
