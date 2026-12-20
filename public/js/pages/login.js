  function redirectAfterLogin() {
    const next = new URLSearchParams(location.search).get('next') || '';
    if (next && /^[a-zA-Z0-9_./?=&%-]+$/.test(next) && !next.includes('..') && !next.startsWith('//')) location.href = next;
    else location.href = 'dashboard.html';
  }
  Api.redirectIfAuthenticated(redirectAfterLogin);
  initAuthSlider();
  initGoogleButton('google-btn');

  if (new URLSearchParams(location.search).get('reinitialise')) {
    document.getElementById('error-box').innerHTML =
      `<div style="background:var(--emerald-light); color:var(--emerald); padding:10px 14px; border-radius:8px; margin-bottom:14px; font-size:0.85rem;">Mot de passe réinitialisé avec succès. Vous pouvez vous connecter.</div>`;
  }

  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errorBox = document.getElementById('error-box');
    errorBox.innerHTML = '';
    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;
    const restore = setButtonLoading(e.target.querySelector('button[type=submit]'), 'Connexion…');
    try {
      const { token, user } = await Api.post('/auth/login', { email, password });
      Api.setSession(token, user);
      redirectAfterLogin();
    } catch (err) {
      errorBox.innerHTML = `<div class="error-box">${escapeHtml(err.message)}</div>`;
      restore();
    }
  });
