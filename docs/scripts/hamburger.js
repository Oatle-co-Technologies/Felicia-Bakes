const hamburger = document.getElementById('hamburger');
const navigation = document.getElementById('mobileNav');

if (hamburger && navigation) {
  function setMenuOpen(open) {
    navigation.classList.toggle('show', open);
    hamburger.setAttribute('aria-expanded', String(open));
    hamburger.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  }

  hamburger.addEventListener('click', () => {
    setMenuOpen(!navigation.classList.contains('show'));
  });

  navigation.addEventListener('click', event => {
    if (event.target.closest('a')) setMenuOpen(false);
  });

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && navigation.classList.contains('show')) {
      setMenuOpen(false);
      hamburger.focus();
    }
  });

  document.addEventListener('click', event => {
    if (!hamburger.contains(event.target) && !navigation.contains(event.target)) {
      setMenuOpen(false);
    }
  });

  window.matchMedia('(max-width: 768px)').addEventListener('change', () => setMenuOpen(false));
}
