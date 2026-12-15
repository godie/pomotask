export function PixcompBadge() {
  return (
    <div className="fixed bottom-20 left-3 z-40 flex items-center gap-2 rounded-full border border-outline/20 bg-surface/85 px-3 py-1 text-xs text-on_surface_variant shadow-lg backdrop-blur md:bottom-4">
      <a
        href="https://pixcomp.com"
        target="_blank"
        rel="noreferrer"
        aria-label="Pixcomp"
      >
        <img
          src="/img/powered-pixcomp.png"
          alt="Pixcomp"
          className="h-4 w-auto"
        />
      </a>
      <span>© 2026</span>
      <a
        href="https://www.facebook.com/PixcompStudio/"
        target="_blank"
        rel="noreferrer"
        aria-label="Pixcomp on Facebook"
        className="font-bold text-on_surface_variant transition-colors hover:text-primary"
      >
        FB
      </a>
      <a
        href="https://www.instagram.com/pixcompstudio"
        target="_blank"
        rel="noreferrer"
        aria-label="Pixcomp on Instagram"
        className="font-bold text-on_surface_variant transition-colors hover:text-primary"
      >
        IG
      </a>
    </div>
  );
}
