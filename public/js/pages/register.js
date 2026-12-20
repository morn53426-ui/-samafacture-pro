  function redirectAfterLogin() {
    const next = new URLSearchParams(location.search).get('next') || '';
    if (next && /^[a-zA-Z0-9_./?=&%-]+$/.test(next) && !next.includes('..') && !next.startsWith('//')) location.href = next;
    else location.href = 'dashboard.html';
  }
  Api.redirectIfAuthenticated(redirectAfterLogin);
  initAuthSlider();
  initGoogleButton('google-btn');

  const resendButton = document.getElementById('resend-verification');
  resendButton.addEventListener('click', async () => {
    const result = document.getElementById('verification-resend-result');
    result.textContent = '';
    const restore = setButtonLoading(resendButton, 'Envoi…');
    try {
      const { message } = await Api.post('/auth/renvoyer-verification-public', {
        email: document.getElementById('verification-email').textContent
      });
      result.textContent = message;
    } catch (err) {
      result.textContent = err.message;
    } finally {
      restore();
    }
  });

  document.getElementById('register-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errorBox = document.getElementById('error-box');
    errorBox.replaceChildren();
    const nom = document.getElementById('nom').value.trim();
    const entreprise_nom = document.getElementById('entreprise_nom').value.trim();
    const email = document.getElementById('email').value.trim();
    const password = document.getElementById('password').value;
    const acceptTerms = document.getElementById('accept-terms').checked;
    const plan = document.getElementById('trial-plan').value;
    const restore = setButtonLoading(e.target.querySelector('button[type=submit]'), 'Création du compte…');
    try {
      const { user, email_verification_required: verificationRequired } = await Api.post('/auth/register', {
        nom, email, password, entreprise_nom, acceptTerms, plan
      });
      if (!user || !verificationRequired) {
        throw new Error('La réponse du serveur ne confirme pas le statut de vérification email. Réessayez ou contactez le support.');
      }
      document.getElementById('verification-email').textContent = user.email || email;
      document.getElementById('register-form').hidden = true;
      const googleButton = document.getElementById('google-btn');
      googleButton.hidden = true;
      // initGoogleButton() pose un display inline non important : sans !important, le bouton
      // resterait visible au-dessus du panneau d'attente si Google est configuré.
      googleButton.style.setProperty('display', 'none', 'important');
      document.getElementById('verification-pending').hidden = false;
      restore();
    } catch (err) {
      const message = document.createElement('div');
      message.className = 'error-box';
      message.textContent = err.message;
      errorBox.replaceChildren(message);
      restore();
    }
  });
