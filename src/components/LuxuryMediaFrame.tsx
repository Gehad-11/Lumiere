import { useState } from 'react';

interface LuxuryMediaFrameProps {
  src: string;
  alt: string;
  className?: string;
  imgClassName?: string;
  kenBurns?: boolean;
  scrim?: 'hero' | 'card' | 'subtle' | 'none';
  children?: React.ReactNode;
}

export function LuxuryMediaFrame({
  src,
  alt,
  className = '',
  imgClassName = '',
  kenBurns = false,
  scrim = 'hero',
  children,
}: LuxuryMediaFrameProps) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  const scrimClass =
    scrim === 'hero'
      ? 'bg-gradient-to-t from-[#120D24]/92 via-[#16102C]/55 to-[#120D24]/25'
      : scrim === 'card'
        ? 'bg-gradient-to-t from-[#120D24]/90 via-[#16102C]/40 to-transparent'
        : scrim === 'subtle'
          ? 'bg-gradient-to-r from-[#120D24]/88 via-[#16102C]/68 to-[#120D24]/40'
          : '';

  return (
    <div
      className={`relative overflow-hidden bg-gradient-to-br from-[#231942] via-[#1B1434] to-[#2E204E] ${className}`}
    >
      {!failed ? (
        <img
          src={src}
          alt={alt}
          referrerPolicy="no-referrer"
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-500 ${
            loaded ? 'opacity-100' : 'opacity-0'
          } ${kenBurns ? 'animate-luxury-kenburns' : ''} ${imgClassName}`}
        />
      ) : (
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(214,180,108,0.28),transparent_60%),radial-gradient(ellipse_at_bottom_left,rgba(139,92,246,0.3),transparent_60%)]"
        />
      )}

      {scrim !== 'none' && (
        <div
          aria-hidden="true"
          className={`absolute inset-0 pointer-events-none ${scrimClass}`}
        />
      )}

      {/* Fine champagne-gold inner border sheen */}
      <div
        aria-hidden="true"
        className="absolute inset-0 pointer-events-none rounded-[inherit] ring-1 ring-inset ring-[#E5C98B]/20"
      />

      {children}
    </div>
  );
}
