  (async () => {
    const msg = document.getElementById('msg');
    const form = document.getElementById('resend-form');
    const emailInput = document.getElementById('resend-email');
    const resendResult = document.getElementById('resend-result');
    const loginLink = document.getElementById('login-link');
    const token = new URLSearchParams(location.search).get('token') || '';

    if (!token) {
      msg.textContent = 'Saisissez votre adresse pour demander un nouveau lien de confirmation.';
      form.hidden = false;
      loginLink.hidden = false;
    } else {
      try {
        const { message } = await Api.post('/auth/verifier-email', { token });
        msg.textContent = message + ' Connectez-vous pour ouvrir votre espace.';
        loginLink.hidden = false;
      } catch (err) {
        msg.textContent = err.message;
        form.hidden = false;
        loginLink.hidden = false;
      }
    }

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      resendResult.textContent = '';
      const restore = setButtonLoading(document.getElementById('resend-submit'), 'Envoi…');
      try {
        const { message } = await Api.post('/auth/renvoyer-verification-public', {
          email: emailInput.value.trim()
        });
        resendResult.textContent = message;
      } catch (err) {
        resendResult.textContent = err.message;
      } finally {
        restore();
      }
    });
  })();
