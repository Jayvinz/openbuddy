import type { CSSProperties } from 'react';
import { Aperture, Braces, Cpu, FlaskConical, Sparkles, SquareTerminal } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Harness, Maturity } from '../types';

const KERNEL_ICONS: Record<string, LucideIcon> = {
  omp: Aperture,
  opencode: Braces,
  claude: Sparkles,
  codex: SquareTerminal,
  mock: FlaskConical,
};

const KERNEL_SHORT: Record<string, string> = {
  omp: 'OMP',
  opencode: 'OC',
  claude: 'CC',
  codex: 'CX',
  mock: 'DEMO',
};

const GLYPH_SPEC = {
  xs: { box: 18, icon: 11 },
  sm: { box: 28, icon: 15 },
  md: { box: 38, icon: 19 },
  lg: { box: 48, icon: 24 },
} as const;

export function KernelGlyph({
  harness,
  size = 'sm',
  className = '',
}: {
  harness?: Pick<Harness, 'id' | 'accent' | 'name'> | null;
  size?: keyof typeof GLYPH_SPEC;
  className?: string;
}) {
  const Icon = (harness && KERNEL_ICONS[harness.id]) || Cpu;
  const spec = GLYPH_SPEC[size];
  const accent = harness?.accent || '#52605a';
  return (
    <span
      className={`kglyph kglyph-${size} ${className}`}
      style={{ '--kg': accent, width: spec.box, height: spec.box } as CSSProperties}
      aria-hidden="true"
    >
      <Icon size={spec.icon} strokeWidth={2.2} />
    </span>
  );
}

export function KernelPill({ harness, fallbackName = '内核' }: { harness?: Harness | null; fallbackName?: string }) {
  return (
    <span className="kernel-pill" title={harness?.tagline || fallbackName}>
      <KernelGlyph harness={harness} size="xs" />
      <span>{harness?.name || fallbackName}</span>
    </span>
  );
}

export function MaturityBadge({ maturity }: { maturity: Maturity }) {
  const label = maturity === 'verified' ? '已验证' : maturity === 'beta' ? 'Beta' : '离线演示';
  return <span className={`maturity maturity-${maturity}`}>{label}</span>;
}

export function kernelShortLabel(harness?: Pick<Harness, 'id' | 'name'> | null, fallbackId?: string): string {
  const id = harness?.id || fallbackId || '';
  if (id && KERNEL_SHORT[id]) return KERNEL_SHORT[id];
  const name = harness?.name || id || '?';
  return name.replace(/\s+/g, '').slice(0, 4).toUpperCase();
}
