'use strict';

(function () {
  const chatBox = document.getElementById('lf-chat-messages');
  const chatForm = document.getElementById('lf-chat-form');
  const chatInput = document.getElementById('lf-chat-input');
  const chatError = document.getElementById('lf-chat-error');

  if (!chatBox || !chatForm || !chatInput) return;

  const convId = Number(chatBox.dataset.conversationId);
  const myUserId = Number(chatBox.dataset.userId);
  const csrfMeta = document.querySelector('meta[name="csrf-token"]');
  const csrfToken = csrfMeta ? csrfMeta.getAttribute('content') : '';

  const scrollToBottom = () => {
    chatBox.scrollTop = chatBox.scrollHeight;
  };
  scrollToBottom();

  const renderedIds = new Set(
    Array.from(chatBox.querySelectorAll('[data-msg-id]')).map((el) => Number(el.dataset.msgId))
  );

  function appendMessage(msg) {
    if (msg.id && renderedIds.has(Number(msg.id))) return;
    if (msg.id) renderedIds.add(Number(msg.id));

    const emptyNotice = document.getElementById('lf-chat-empty');
    if (emptyNotice) emptyNotice.remove();

    const mine = Number(msg.sender_id) === myUserId;
    const bubble = document.createElement('div');
    bubble.className = `lf-chat-bubble ${mine ? 'mine' : 'theirs'}`;
    if (msg.id) bubble.dataset.msgId = String(msg.id);

    const meta = document.createElement('div');
    meta.className = 'small fw-semibold mb-1 opacity-75';
    meta.textContent = mine ? 'You' : (msg.sender_name || 'Participant');

    const bodyEl = document.createElement('div');
    bodyEl.textContent = msg.body;

    const timeEl = document.createElement('div');
    timeEl.className = 'mt-1 opacity-75';
    timeEl.style.fontSize = '0.72rem';
    timeEl.textContent = msg.created_at ? new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Just now';

    bubble.appendChild(meta);
    bubble.appendChild(bodyEl);
    bubble.appendChild(timeEl);
    chatBox.appendChild(bubble);
    scrollToBottom();
  }

  let socketConnected = false;
  if (typeof window.io === 'function') {
    const socket = window.lfSocket || window.io({ transports: ['websocket', 'polling'] });
    window.lfSocket = socket;

    socket.on('connect', () => {
      socket.emit('chat:join', convId, (ack) => {
        if (ack && ack.ok) socketConnected = true;
      });
    });

    if (socket.connected) {
      socket.emit('chat:join', convId, (ack) => {
        if (ack && ack.ok) socketConnected = true;
      });
    }

    socket.on('chat:message', (msg) => {
      if (Number(msg.conversation_id) === convId) {
        appendMessage(msg);
      }
    });
  }

  // IME-safe Enter to send (Shift+Enter inserts newline)
  chatInput.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      chatForm.requestSubmit();
    }
  });

  chatForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = chatInput.value.trim();
    if (!body) return;
    if (chatError) chatError.classList.add('d-none');

    if (socketConnected && window.lfSocket) {
      window.lfSocket.emit('chat:send', { conversationId: convId, body }, (ack) => {
        if (ack && ack.ok) {
          chatInput.value = '';
          if (ack.message) appendMessage(ack.message);
        } else if (chatError) {
          chatError.textContent = (ack && ack.error) || 'Failed to send message.';
          chatError.classList.remove('d-none');
        }
      });
      return;
    }

    // Progressive-enhancement Fetch fallback
    try {
      const res = await fetch(chatForm.action, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken,
          'X-Requested-With': 'fetch'
        },
        body: JSON.stringify({ body })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not send message.');
      chatInput.value = '';
      if (data.message) appendMessage(data.message);
    } catch (err) {
      if (chatError) {
        chatError.textContent = err.message;
        chatError.classList.remove('d-none');
      }
    }
  });
})();
