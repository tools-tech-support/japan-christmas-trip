(() => {
  const dateLinks = document.querySelectorAll('.date-link');

  function updateCurrentDate() {
    for (const link of dateLinks) {
      if (link.hash === location.hash) {
        link.setAttribute('aria-current', 'location');
      } else {
        link.removeAttribute('aria-current');
      }
    }
  }

  // Keep existing slide references usable as anchors in the itinerary.
  window.jumpToSlide = (number) => {
    const section = document.getElementById('slide-' + number);
    if (!section) return;

    const fragment = '#' + section.id;
    if (location.hash === fragment) {
      section.scrollIntoView();
    } else {
      location.hash = fragment;
    }
  };

  window.addEventListener('hashchange', updateCurrentDate);
  updateCurrentDate();
})();
