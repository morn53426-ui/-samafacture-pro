  function redirectAfterLogin() {
    const next = new URLSearchParams(location.search).get('next') || '';
    if (next && /^[a-zA-Z0-9_./?=&%-]+$/.test(next) && !next.includes('..') && !next.startsWith('//')) location.href = next;
    else location.href = 'dashboard.html';
  }
  Api.redirectIfAuthenticated(redirectAfterLogin);
  initAuthSlider();
  initGoogleButton('google-btn');

  document.getElementById('register-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errorBox = document.getElementById('error-box');
    errorBox.innerHTML = '';
    const nom = document.getElementById('nom').value.trim();
    const entreprise_nom = document.getElementById('entreprise_nom').value.trim();
    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;
    const acceptTerms = document.getElementById('accept-terms').checked;
    const plan = document.getElementById('trial-plan').value;
    const restore = setButtonLoading(e.target.querySelector('button[type=submit]'), 'Création du compte…');
    try {
      const { token, user } = await Api.post('/auth/register', { nom, email, password, entreprise_nom, acceptTerms, plan });
      Api.setSession(token, user);
      redirectAfterLogin();
    } catch (err) {
      errorBox.innerHTML = `<div class="error-box">${escapeHtml(err.message)}</div>`;
      restore();
    }
  });
