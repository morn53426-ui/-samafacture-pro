  initAuthSlider();

  const token = new URLSearchParams(location.search).get('token');
  if (!token) {
    document.getElementById('reset-form').style.display = 'none';
    document.getElementById('no-token-box').style.display = 'block';
  }

  document.getElementById('reset-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errorBox = document.getElementById('error-box');
    errorBox.innerHTML = '';
    const password = document.getElementById('password').value;
    const password2 = document.getElementById('password2').value;

    if (password !== password2) {
      errorBox.innerHTML = `<div class="error-box">Les mots de passe ne correspondent pas.</div>`;
      return;
    }

    const restore = setButtonLoading(e.target.querySelector('button[type=submit]'), 'Réinitialisation…');
    try {
      await Api.post('/auth/reinitialiser-mot-de-passe', { token, password });
      Api.clearSession();
      location.href = 'login.html?reinitialise=1';
    } catch (err) {
      errorBox.innerHTML = `<div class="error-box">${escapeHtml(err.message)}</div>`;
      restore();
    }
  });
