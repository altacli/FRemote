interface FRemoteLogoProps {
  size?: number;
  className?: string;
}

/**
 * FRemote RDP simgesi: uzak masaüstü ekranı ve çift yönlü bağlantı okları.
 */
export function FRemoteLogo({ size = 26, className = '' }: FRemoteLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <rect width="32" height="32" rx="8" fill="#1D4ED8" />
      <rect
        x="5"
        y="7"
        width="22"
        height="14.5"
        rx="2.5"
        fill="#0F172A"
        stroke="#BFDBFE"
        strokeWidth="1.5"
      />
      {/* Çift yönlü RDP bağlantı okları */}
      <path
        d="M11 12.25H19.5M19.5 12.25L17.25 10M19.5 12.25L17.25 14.5"
        stroke="#60A5FA"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M21 16.5H12.5M12.5 16.5L14.75 14.25M12.5 16.5L14.75 18.75"
        stroke="#E0F2FE"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Monitör ayağı */}
      <path
        d="M16 21.5V24.5M11.5 24.5H20.5"
        stroke="#BFDBFE"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
    </svg>
  );
}
