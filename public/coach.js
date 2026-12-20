import { contextFor, localSummary } from './coach-data.js';
import { shiftDay } from './model.js';
import { icon } from './icons.js';

export function isSummary(message) {
  return /\b(summary|summari[sz]e|overview|recap)\b/i.test(message)
    && !/\b(add|create|record|log|save|schedule|remind|set|update)\b/i.test(message);
}

export function createCoach({ snapshot, active, token }) {
  const dialog = document.querySelector('#coach');
  let prefs = {};
  let controller;
  const on = () => prefs.enabled !== 'Off';
  function open() {
    if (!on()) return;
    controller?.abort();
    controller = new AbortController();
    const { signal } = controller;
    const history = [];
    dialog.innerHTML = '<div class="coach-thread" role="status" aria-atomic="true"></div><form>' +
      '<svg class="coach-star" aria-hidden="true" viewBox="0 0 32 32">' +
      '<defs><linearGradient id="streak-light" x2="1" y2="1"><stop stop-color="#83eaff"/>' +
      '<stop offset=".48" stop-color="#d5beff"/><stop offset="1" stop-color="#ffafab"/></linearGradient></defs>' +
      '<path fill="url(#streak-light)" d="M15 2C17 12 19 14 29 16C19 18 17 20 15 30C13 20 11 18 1 16C11 14 13 12 15 2Z"/>' +
      '<path fill="#fff" d="M26 1Q26.5 5.5 31 6Q26.5 6.5 26 11Q25.5 6.5 21 6Q25.5 5.5 26 1"/></svg>' +
      '<textarea rows="1" required maxlength="1500" autofocus aria-label="Ask Streak" placeholder="Ask Streak"></textarea>' +
      '<button type="submit" aria-label="Send question" class="send">' + icon('arrow',22) + '</button>' +
      '<button type="button" class="coach-close" aria-label="Close">' + icon('close',19) + '</button></form>';
    const input = dialog.querySelector('textarea');
    const thread = dialog.querySelector('.coach-thread');
    const send = dialog.querySelector('.send');
    dialog.onclick = e => {
      if (e.target === dialog || e.target.closest('.coach-close')) dialog.close();
    };
    dialog.onclose = () => controller.abort();
    input.oninput = () => {
      input.style.height = 'auto';
      input.style.height = input.scrollHeight + 'px';
      send.hidden = !input.value.trim();
    };
    send.hidden = true;
    input.onkeydown = event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        input.form.requestSubmit();
      }
    };
    dialog.onsubmit = async event => {
      event.preventDefault();
      const message = input.value.trim();
      if (!message || send.disabled) return;
      send.disabled = true;
      input.readOnly = true;
      thread.className = 'coach-thread pending';
      thread.textContent = 'Thinking…';
      try {
        const summary = isSummary(message);
        let context = {};
        if (!/^(hi|hello|hey|hiya|namaste)[!?.\s]*$/i.test(message)) {
          const state = snapshot();
          if (!state.ready) throw Error('Wait for your tracker to sync, then try again.');
          const end = state.day;
          const range = /\b(month|30 days)\b/i.test(message) || (isSummary(message) && !/\b(today|week|7 days)\b/i.test(message)) ? 30 : 7;
          const data = { ...state.data };
          const start = shiftDay(end,1-2*range);
          const loaded = shiftDay(end,1-state.loadedDays);
          if (start < loaded) {
            const prior = await active().aiEntries(Date.parse(start+'T00:00'), Date.parse(loaded+'T00:00'));
            data.entries = [...prior,...data.entries];
          }
          if (signal.aborted) return;
          context = contextFor({ mode:'ask', data, end, range, preferences:prefs, habits:state.habits });
          context.history = history.slice(-2);
          if (summary) { delete context.daily; delete context.dailyColumns; }
        }
        let answer;
        try {
          const response = await fetch('/api/ai', { method:'POST', signal,
            headers:{ 'Content-Type':'application/json', Authorization:'Bearer ' + await token() },
            body:JSON.stringify({ mode:summary ? 'summary' : 'ask', message, context }) });
          const result = await response.json().catch(() => ({}));
          if (!response.ok || !result.answer) throw Error(result.error || 'AI is unavailable. Try again later.');
          answer = result.answer;
        } catch (error) {
          if (!summary || signal.aborted) throw error;
          answer = localSummary(context) + '\n\nAI unavailable · ' + error.message;
        }
        if (signal.aborted) return;
        history.push([message.slice(0,300),answer.slice(0,650)]);
        thread.className = 'coach-thread';
        thread.textContent = answer;
        thread.scrollTop = 0;
        input.value = '';
        input.placeholder = 'Ask a follow-up';
        input.oninput();
      } catch (error) {
        if (!signal.aborted) {
          thread.className = 'coach-thread failed';
          thread.textContent = error.message;
        }
      } finally {
        send.disabled = input.readOnly = false;
      }
    };
    dialog.showModal();
  }
  return {
    open, on,
    launcher: () => '<button type="button" class="coach-launch" data-ai="ask" aria-haspopup="dialog">✦ Ask AI</button>',
    setPreferences(value) {
      prefs = value || {};
      if (!on() && dialog.open) dialog.close();
    },
    toggled: () => ({ ...prefs, enabled:on() ? 'Off' : 'On' }),
  };
}
