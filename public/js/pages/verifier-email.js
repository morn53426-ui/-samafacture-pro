  (async () => {
    const msg = document.getElementById('msg');
    const token = new URLSearchParams(location.search).get('token') || '';
    try {
      const { message } = await Api.post('/auth/verifier-email', { token });
      msg.textContent = message;
    } catch (err) {
      msg.textContent = err.message;
    }
  })();
