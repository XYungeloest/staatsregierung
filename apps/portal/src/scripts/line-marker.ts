/** Die Markierung folgt der Auswahl und einem Umbruch, ohne die Zeile zu verschieben. */
export function lineMarker(track: HTMLElement) {
  let active: HTMLElement | undefined;
  function place() {
    if (!active || !track.offsetHeight) return;
    track.style.setProperty('--line-offset', `${active.offsetTop + (active.offsetHeight - 28) / 2}px`);
  }
  new ResizeObserver(place).observe(track);
  return (row: HTMLElement) => {
    active = row;
    place();
  };
}
