/** Measure the selected row only on selection or reflow. The line itself never takes space. */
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
