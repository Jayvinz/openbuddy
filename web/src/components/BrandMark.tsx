import { useId } from 'react';

export function BrandMark({ size = 30, className = '' }: { size?: number; className?: string }) {
  const rawId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const gradientId = `ob-grad-${rawId}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradientId} x1="4" y1="2" x2="28" y2="30" gradientUnits="userSpaceOnUse">
          <stop stopColor="#1f6249" />
          <stop offset="1" stopColor="#0a3527" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill={`url(#${gradientId})`} />
      <rect x="0.5" y="0.5" width="31" height="31" rx="8.5" stroke="rgba(255,255,255,0.14)" />
      <path
        d="M9.5 11.2h13a3 3 0 0 1 3 3v5.4a3 3 0 0 1-3 3h-6.7L10.6 26v-3.4h-1.1a3 3 0 0 1-3-3v-5.4a3 3 0 0 1 3-3Z"
        fill="#f7faf8"
      />
      <circle cx="12.6" cy="16.9" r="1.45" fill="#0f7a5a" />
      <circle cx="16.8" cy="16.9" r="1.45" fill="#0f7a5a" />
      <circle cx="21" cy="16.9" r="1.45" fill="#9bd13f" />
    </svg>
  );
}
