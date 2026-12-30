import animateScrollTo from 'animated-scroll-to';

export function scrollToHeading(id: string) {
  const heading = document.getElementById(id);

  if (heading) {
    animateScrollTo(heading.offsetTop - 80, { maxDuration: 300 });
  }
}
