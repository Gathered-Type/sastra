export function appViewport() {
  const viewport = window.visualViewport;
  const offsetTop = viewport?.offsetTop ?? 0;
  const titlebar = document.querySelector(".pwa-titlebar")?.getBoundingClientRect().bottom ?? 0;
  const covered = Math.max(0, titlebar - offsetTop);
  return {
    offsetTop: offsetTop + covered,
    height: Math.max(0, (viewport?.height ?? window.innerHeight) - covered),
  };
}
