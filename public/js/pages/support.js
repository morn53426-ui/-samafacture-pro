  const user = Api.currentUser();
  if (user?.entreprise_email) document.getElementById('email').value = user.entreprise_email;

  document.getElementById('support-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const sujet = document.getElementById('sujet').value;
    const email = document.getElementById('email').value;
    const message = document.getElementById('message').value;

    const body = `De : ${email}\n\n${message}`;
    const mailto = `mailto:support@samafacture.pro?subject=${encodeURIComponent('[Sunupilot] ' + sujet)}&body=${encodeURIComponent(body)}`;
    window.location.href = mailto;

    document.getElementById('msg').innerHTML = `<div style="background:var(--emerald-light); color:var(--emerald); padding:10px 14px; border-radius:8px; margin-bottom:14px; font-size:0.85rem;">Votre messagerie va s'ouvrir avec le message pré-rempli ✓</div>`;
  });
