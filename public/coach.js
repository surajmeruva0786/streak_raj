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
    dialog.innerHTML = '<div class="coach-thread" role="status"></div><form>' +
      '<span aria-hidden="true">✦</span><textarea rows="1" required maxlength="1500" autofocus aria-label="Ask Streak" placeholder="Ask Streak…"></textarea>' +
      '<button aria-label="Send question" class="send">↑</button>' +
      '<button type="button" class="icon-button" aria-label="Close">' + icon('close') + '</button></form>';
    const input = dialog.querySelector('textarea');
    const thread = dialog.querySelector('.coach-thread');
    const send = dialog.querySelector('.send');
    dialog.onclick = e => {
      if (e.target === dialog || e.target.closest('.icon-button')) dialog.close();
    };
    dialog.onclose = () => controller.abort();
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
        thread.textContent = answer;
        thread.scrollTop = 0;
        input.value = '';
        input.placeholder = 'Ask a follow-up…';
      } catch (error) {
        if (!signal.aborted) thread.textContent = error.message;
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
