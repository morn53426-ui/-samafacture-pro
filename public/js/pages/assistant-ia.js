  requireAuthPage();
  renderSidebar('assistant-ia');

  // ---------------------------------------------------------------------
  // Connecté à l'API /api/assistant — voir server/routes/assistant.js.
  // L'historique et les réponses viennent réellement du serveur.
  // ---------------------------------------------------------------------

  const SUGGESTIONS = [
    { icon: 'receipt', text: 'Crée une facture pour un client' },
    { icon: 'bar-chart', text: 'Résume mes ventes du mois' },
    { icon: 'clock', text: 'Quels clients sont en retard de paiement ?' },
    { icon: 'mail', text: 'Rédige une relance de facture impayée' },
    { icon: 'package', text: 'Ajoute un nouveau produit au catalogue' },
    { icon: 'calendar-clock', text: 'Analyse les créances attendues sur 30 jours' },
    { icon: 'alert-triangle', text: 'Quels produits sont sous leur seuil de stock ?' },
    { icon: 'users', text: 'Quels clients n’ont pas commandé depuis 90 jours ?' }
  ];

  let conversations = [];
  let activeConversationId = null;

  function formatHeure(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  }

  async function loadConversations() {
    try {
      const { conversations: list } = await Api.get('/assistant/conversations');
      conversations = list.map(c => ({ id: c.id, title: c.titre, updated: formatDate(c.updated_at), messages: null }));
    } catch (err) {
      conversations = [];
    }
    renderHistory();
  }

  function renderHistory() {
    const list = document.getElementById('ia-history-list');
    if (!conversations.length) {
      list.innerHTML = `<div class="ia-history-empty">Aucune conversation pour l'instant.</div>`;
      return;
    }
    list.innerHTML = conversations.map(c => `
      <button type="button" class="ia-history-item ${c.id === activeConversationId ? 'active' : ''}" ${sfClick('loadConversation', c.id)}>
        <div class="h-title">${escapeHtml(c.title)}</div>
        <div class="h-meta">${escapeHtml(c.updated)}</div>
      </button>
    `).join('');
  }

  function renderSuggestions() {
    const box = document.getElementById('ia-suggestions');
    box.innerHTML = SUGGESTIONS.map(s => '<button type="button" class="ia-chip"' + sfClick('useSuggestion', '$this') + '>' + Icon(s.icon) + ' ' + escapeHtml(s.text) + '</button>').join('');
  }

  function useSuggestion(btn) {
    const text = btn.textContent.trim();
    const input = document.getElementById('ia-input');
    input.value = text;
    input.focus();
    autoGrow(input);
  }

  function renderMessages() {
    const box = document.getElementById('ia-messages');
    const conv = conversations.find(c => c.id === activeConversationId);
    if (!conv || !conv.messages || conv.messages.length === 0) {
      box.innerHTML = `
        <div class="ia-empty-state">
          <div class="ic">${Icon('message-circle')}</div>
          <h3>Comment puis-je vous aider ?</h3>
          <p>Choisissez une suggestion ci-dessous ou décrivez ce dont vous avez besoin.</p>
        </div>`;
      return;
    }
    box.innerHTML = conv.messages.map(m => `
      <div class="ia-msg ${m.role}">
        <div class="ia-avatar-sm">${m.role === 'assistant' ? Icon('message-circle') : (escapeHtml(initials(Api.currentUser()?.nom)) || Icon('users'))}</div>
        <div>
          <div class="ia-bubble">${escapeHtml(m.text)}</div>
          <div class="ia-msg-time">${escapeHtml(m.time)}</div>
        </div>
      </div>
    `).join('');
    box.scrollTop = box.scrollHeight;
  }

  function startNewConversation() {
    activeConversationId = null;
    renderHistory();
    renderMessages();
    document.getElementById('ia-input').focus();
    if (window.innerWidth <= 900) toggleHistoryPanel(false);
  }

  async function loadConversation(id) {
    activeConversationId = id;
    renderHistory();
    const conv = conversations.find(c => c.id === id);
    if (conv && !conv.messages) {
      try {
        const { messages } = await Api.get(`/assistant/conversations/${id}`);
        conv.messages = messages.map(m => ({ role: m.role, text: m.contenu, time: formatHeure(m.created_at) }));
      } catch (err) {
        conv.messages = [];
      }
    }
    renderMessages();
    if (window.innerWidth <= 900) toggleHistoryPanel(false);
  }

  function toggleHistoryPanel(force) {
    document.getElementById('ia-history-panel').classList.toggle('show', force);
  }

  function nowLabel() {
    return new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  }

  function autoGrow(el) {
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 120) + 'px';
  }

  function showTyping() {
    const box = document.getElementById('ia-messages');
    const el = document.createElement('div');
    el.className = 'ia-msg assistant';
    el.id = 'ia-typing-row';
    el.innerHTML = `
      <div class="ia-avatar-sm">${Icon('message-circle')}</div>
      <div class="ia-bubble"><div class="ia-typing"><span></span><span></span><span></span></div></div>
    `;
    box.appendChild(el);
    box.scrollTop = box.scrollHeight;
  }

  function hideTyping() {
    document.getElementById('ia-typing-row')?.remove();
  }

  async function sendMessage() {
    const input = document.getElementById('ia-input');
    const text = input.value.trim();
    if (!text) return;

    // Conversation locale temporaire tant que le serveur n'a pas encore renvoyé
    // d'identifiant réel (première question d'une nouvelle conversation).
    let conv;
    if (!activeConversationId) {
      conv = { id: 'temp', title: text.slice(0, 40) || 'Nouvelle conversation', updated: "À l'instant", messages: [] };
      conversations.unshift(conv);
      activeConversationId = 'temp';
    } else {
      conv = conversations.find(c => c.id === activeConversationId);
    }
    conv.messages = conv.messages || [];
    conv.messages.push({ role: 'user', text, time: nowLabel() });
    conv.updated = "À l'instant";

    input.value = '';
    autoGrow(input);
    renderHistory();
    renderMessages();

    document.getElementById('ia-send-btn').disabled = true;
    showTyping();

    try {
      const payload = { message: text };
      if (typeof activeConversationId === 'number') payload.conversation_id = activeConversationId;
      const data = await Api.post('/assistant/message', payload);

      hideTyping();

      // Remplace l'ID temporaire par le vrai ID renvoyé par le serveur, une fois connu.
      if (activeConversationId === 'temp') {
        conv.id = data.conversation_id;
        activeConversationId = data.conversation_id;
      }
      conv.messages.push({ role: 'assistant', text: data.reponse, time: nowLabel() });
      renderMessages();
      renderHistory();
    } catch (err) {
      hideTyping();
      conv.messages.push({
        role: 'assistant',
        text: String(err.message || '').replace(/Assistant\s+IA/gu, 'Assistant'),
        time: nowLabel()
      });
      renderMessages();
    } finally {
      document.getElementById('ia-send-btn').disabled = false;
    }
  }

  document.getElementById('ia-input').addEventListener('input', function () { autoGrow(this); });
  document.getElementById('ia-input').addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });

  renderSuggestions();
  renderMessages();
  loadConversations();
