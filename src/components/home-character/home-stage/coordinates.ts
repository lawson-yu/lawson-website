export type HomeTransitionCoordinates = {
  documentTop: number;
  pinHeight: number;
};

export function measureHomeTransitionCoordinates(
  section: HTMLElement,
  pin: HTMLElement | null = section.querySelector<HTMLElement>(".particle-transition__pin"),
): HomeTransitionCoordinates {
  return {
    documentTop: section.getBoundingClientRect().top + window.scrollY,
    pinHeight: pin?.getBoundingClientRect().height ?? 0,
  };
}
