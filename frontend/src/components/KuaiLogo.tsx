interface KuaiLogoProps {
  size?: number;
  className?: string;
}

export function KuaiLogo({ size = 34, className = "" }: KuaiLogoProps) {
  return (
    <img
      src="/logo.jpeg"
      alt="Kuai Vocab"
      width={size}
      height={size}
      className={`kuai-logo-img ${className}`.trim()}
    />
  );
}
