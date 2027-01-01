// Diaporama partagé par les pages de connexion et d'inscription.
// Navigation manuelle uniquement : aucun défilement automatique sur un écran d'accès.
const AUTH_SLIDES = [
  {
    src: 'images/auth-slide-1.jpg',
    eyebrow: 'Gestion au quotidien',
    title: 'Votre activité, mieux organisée.',
    description: 'Centralisez vos devis, factures et clients dans un seul espace.'
  },
  {
    src: 'images/auth-slide-2.jpg',
    eyebrow: 'Documents professionnels',
    title: 'Des documents clairs et soignés.',
    description: 'Créez des factures professionnelles en quelques clics.'
  },
  {
    src: 'images/auth-slide-3.jpg',
    eyebrow: 'Suivi des règlements',
    title: 'Gardez le contrôle de vos encaissements.',
    description: 'Suivez les règlements et l’évolution de votre activité plus facilement.'
  }
];

const AUTH_FEATURES = [
  { icon: 'check-circle', text: 'Facturation rapide et professionnelle.' },
  { icon: 'users', text: 'Gérez vos clients en quelques clics.' },
  { icon: 'file-text', text: 'Devis et factures conformes.' },
  { icon: 'credit-card', text: 'Paiement via Wave, Orange Money et carte bancaire.' },
  { icon: 'bar-chart', text: 'Tableau de bord intelligent.' }
];

function renderAuthSide() {
  const slidesHtml = AUTH_SLIDES.map((slide, i) =>
    '<div class="auth-slide' + (i === 0 ? ' active' : '') + '" role="group" aria-roledescription="diapositive" aria-label="Diapositive ' + (i + 1) + ' sur ' + AUTH_SLIDES.length + '" aria-hidden="' + (i !== 0) + '">' +
      '<img src="' + slide.src + '" alt="" />' +
    '</div>'
  ).join('');

  const featuresHtml = AUTH_FEATURES.map(m =>
    '<li class="auth-feature-item">' + Icon(m.icon) + '<span>' + m.text + '</span></li>'
  ).join('');

  const dotsHtml = AUTH_SLIDES.map((_, i) =>
    '<button type="button" class="dot' + (i === 0 ? ' active' : '') + '" data-slide-dot="' + i + '" aria-label="Afficher la diapositive ' + (i + 1) + '" aria-current="' + (i === 0) + '"></button>'
  ).join('');

  return ''
    + '<section class="auth-side" id="auth-slider" role="region" aria-roledescription="carrousel" aria-label="Présentation de SUNUPILOT">'
    +   slidesHtml
    +   '<div class="auth-slide-overlay" aria-hidden="true"></div>'
    +   '<div class="auth-content">'
    +     '<div class="auth-badge"><span class="auth-badge-mark"><img src="images/icon-192.png" alt="" /></span><span class="auth-badge-name">Sunupilot</span></div>'
    +     '<div class="auth-slide-caption" aria-live="polite" aria-atomic="true">'
    +       '<span class="eyebrow" data-auth-eyebrow>' + AUTH_SLIDES[0].eyebrow + '</span>'
    +       '<h2 data-auth-title>' + AUTH_SLIDES[0].title + '</h2>'
    +       '<p data-auth-description>' + AUTH_SLIDES[0].description + '</p>'
    +     '</div>'
    +     '<div class="auth-side-footer">'
    +       '<ul class="auth-feature-list">' + featuresHtml + '</ul>'
    +       '<p class="auth-means">Wave · Orange Money · Carte bancaire</p>'
    +       '<div class="auth-slider-controls">'
    +         '<button type="button" class="auth-slider-arrow prev" aria-label="Image précédente">' + Icon('arrow-left') + '</button>'
    +         '<div class="auth-slider-dots" aria-label="Choisir une diapositive">' + dotsHtml + '</div>'
    +         '<button type="button" class="auth-slider-arrow next" aria-label="Image suivante">' + Icon('arrow-right') + '</button>'
    +       '</div>'
    +     '</div>'
    +   '</div>'
    + '</section>';
}

function initAuthSlider() {
  const root = document.getElementById('auth-side-root');
  if (!root) return;
  root.outerHTML = renderAuthSide();

  const slider = document.getElementById('auth-slider');
  if (!slider) return;

  const slides = Array.from(slider.querySelectorAll('.auth-slide'));
  const dots = Array.from(slider.querySelectorAll('[data-slide-dot]'));
  const title = slider.querySelector('[data-auth-title]');
  const eyebrow = slider.querySelector('[data-auth-eyebrow]');
  const description = slider.querySelector('[data-auth-description]');
  let current = 0;

  function show(index) {
    current = (index + slides.length) % slides.length;
    const data = AUTH_SLIDES[current];
    slides.forEach(function (slide, i) {
      const active = i === current;
      slide.classList.toggle('active', active);
      slide.setAttribute('aria-hidden', String(!active));
    });
    dots.forEach(function (dot, i) {
      const active = i === current;
      dot.classList.toggle('active', active);
      dot.setAttribute('aria-current', String(active));
    });
    if (title) title.textContent = data.title;
    if (eyebrow) eyebrow.textContent = data.eyebrow;
    if (description) description.textContent = data.description;
  }

  slider.querySelector('.auth-slider-arrow.next').addEventListener('click', function () { show(current + 1); });
  slider.querySelector('.auth-slider-arrow.prev').addEventListener('click', function () { show(current - 1); });
  dots.forEach(function (dot, i) { dot.addEventListener('click', function () { show(i); }); });

  slider.addEventListener('keydown', function (event) {
    if (event.key === 'ArrowRight') { event.preventDefault(); show(current + 1); }
    if (event.key === 'ArrowLeft') { event.preventDefault(); show(current - 1); }
  });
  slider.addEventListener('touchstart', function (event) {
    slider.dataset.touchStartX = event.changedTouches && event.changedTouches[0] ? String(event.changedTouches[0].clientX) : '';
  }, { passive: true });
  slider.addEventListener('touchend', function (event) {
    const startX = Number(slider.dataset.touchStartX);
    if (!Number.isFinite(startX) || !event.changedTouches || !event.changedTouches[0]) return;
    const delta = event.changedTouches[0].clientX - startX;
    if (Math.abs(delta) > 45) show(current + (delta < 0 ? 1 : -1));
    slider.dataset.touchStartX = '';
  }, { passive: true });

  show(0);
}
