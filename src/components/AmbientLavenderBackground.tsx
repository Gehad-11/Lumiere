export function AmbientLavenderBackground() {
  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 -z-10 overflow-hidden pointer-events-none select-none bg-[#FAF8FC] dark:bg-[#090814] transition-colors duration-300"
    >
      {/* Alabaster-ivory to velvet-twilight atmospheric canvas */}
      <div className="absolute inset-0 bg-gradient-to-br from-[#F7F3FD] via-[#FBF9FE] to-[#F1ECFA] dark:from-[#090814] dark:via-[#110E22] dark:to-[#181230]" />

      {/* Living iris-lavender silk veil (top-left) */}
      <div
        className="animate-lavender-a absolute -top-28 -left-24 w-[48vw] h-[48vw] max-w-[720px] max-h-[720px] rounded-full blur-[95px]"
        style={{
          background:
            'radial-gradient(circle, rgba(167, 139, 250, 0.34) 0%, rgba(196, 181, 253, 0.14) 50%, transparent 74%)',
        }}
      />

      {/* Warm Parisian chandelier champagne-gold bloom (top-right) */}
      <div
        className="animate-champagne-glow absolute -top-24 -right-20 w-[44vw] h-[44vw] max-w-[640px] max-h-[640px] rounded-full blur-[110px]"
        style={{
          background:
            'radial-gradient(circle, rgba(214, 178, 108, 0.28) 0%, rgba(235, 208, 152, 0.11) 48%, transparent 74%)',
        }}
      />

      {/* Royal amethyst evening depth (bottom-right) */}
      <div
        className="animate-lavender-b absolute -bottom-32 -right-24 w-[52vw] h-[52vw] max-w-[760px] max-h-[760px] rounded-full blur-[105px]"
        style={{
          background:
            'radial-gradient(circle, rgba(124, 58, 237, 0.22) 0%, rgba(168, 85, 247, 0.1) 48%, transparent 74%)',
        }}
      />

      {/* Soft wisteria & rose-gold mist (center-left) */}
      <div
        className="animate-lavender-c absolute top-[36%] left-[38%] w-[40vw] h-[40vw] max-w-[580px] max-h-[580px] rounded-full blur-[120px]"
        style={{
          background:
            'radial-gradient(circle, rgba(216, 180, 254, 0.26) 0%, rgba(214, 178, 108, 0.1) 54%, transparent 76%)',
        }}
      />

      {/* Subtle architectural palace hairline grid watermark */}
      <div
        className="absolute inset-0 opacity-[0.22] dark:opacity-[0.1]"
        style={{
          backgroundImage:
            'radial-gradient(circle at 1px 1px, rgba(166, 124, 55, 0.22) 1px, transparent 0)',
          backgroundSize: '40px 40px',
        }}
      />

      {/* Dark mode deeper velvet contrast veil so glass panels & typography pop */}
      <div className="hidden dark:block absolute inset-0 bg-[#080712]/48" />
    </div>
  );
}
