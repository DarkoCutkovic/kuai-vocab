interface KuaiLogoProps {
  size?: number;
  className?: string;
}

/**
 * Custom vector logomark for Kuai Vocab.
 * Inspired by a minimalist Chinese vermilion seal (印章) with
 * hand-tuned geometric strokes for 快.
 */
export function KuaiLogo({ size = 32, className = "" }: KuaiLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`kuai-logo-svg ${className}`.trim()}
      aria-hidden="true"
    >
      {/* Matte vermilion seal body */}
      <rect
        x="1.5"
        y="1.5"
        width="29"
        height="29"
        rx="6.5"
        className="kuai-logo-bg"
      />
      {/* Subtle inner stamp hairline */}
      <rect
        x="4"
        y="4"
        width="24"
        height="24"
        rx="4.25"
        className="kuai-logo-frame"
        strokeWidth="0.9"
      />
      {/* Hand-crafted 快 strokes */}
      <g
        className="kuai-logo-strokes"
        strokeWidth="2.05"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {/* 忄 (standing heart radical) */}
        <path d="M 7.8 13.2 L 6.9 16.8" />
        <path d="M 10.4 8.2 L 10.4 23.8" />
        <path d="M 12.4 12.4 L 13.4 14.2" />

        {/* 夬 (right component) */}
        <path d="M 15.2 12.2 H 22.8 L 22.3 17.2" />
        <path d="M 14.2 17.2 H 24.6" />
        <path d="M 18.8 8.2 V 16.4 C 18.8 20.0 16.8 22.4 13.8 24.0" />
        <path d="M 18.8 17.4 C 20.4 20.2 22.3 22.4 24.8 24.0" />
      </g>
    </svg>
  );
}
