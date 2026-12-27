// OpenAI-compatible streaming shared by local and remote Brains.
import { httpError } from './store.js';

// Separates visible output from <think>…</think> reasoning that some models emit inline.
function splitThinking(raw) {
  let s = raw.replace(/<think>[\s\S]*?<\/think>/g, '');
  const close = s.lastIndexOf('</think>');
  if (close >= 0) s = s.slice(close + '</think>'.length);
  const open = s.indexOf('<think>');
  if (open >= 0) return { text: s.slice(0, open), thinking: true };
  return { text: s, thinking: false };
}

export async function readCompletion(res, { signal, onUpdate, stopIfThinking, stop, name }) {
  let thoughtAnyway = false;
  const decoder = new TextDecoder();
  let buf = '';
  let raw = '';
  let reasoningChars = 0;
  let reasoning = '';
  let finishReason = null;
  const calls = [];
  let last = { text: '', thinking: false, reasoningChars: 0 };
  let lastSent = 0;

  const handle = data => {
    if (data === '[DONE]') return;
    let json;
    try { json = JSON.parse(data); } catch { return; }
    if (json.error) throw httpError(502, `${name} error: ${json.error.message || json.error}`);
    const choice = json.choices?.[0] || {};
    const delta = choice.delta || {};
    if (choice.finish_reason) finishReason = choice.finish_reason;
    const thought = delta.reasoning_content || delta.reasoning || '';
    reasoningChars += thought.length;
    reasoning = (reasoning + thought).slice(0, 100000);
    if (delta.content) raw += delta.content;
    for (const tc of delta.tool_calls || []) {
      const c = (calls[tc.index ?? calls.length] ||= { id: '', name: '', arguments: '' });
      if (tc.id) c.id = tc.id;
      if (tc.function?.name) c.name += tc.function.name;
      if (tc.function?.arguments) c.arguments += tc.function.arguments;
    }
    const split = splitThinking(raw);
    const thinking = split.thinking || (reasoningChars > 0 && !split.text.trim());
    const inline = [...raw.matchAll(/<think>([\s\S]*?)(?:<\/think>|$)/g)].map(m => m[1]).join('\n');
    const next = { text: split.text.trimStart(), thinking, reasoning: (reasoning + inline).slice(0, 100000), reasoningChars: reasoningChars + inline.length };
    if (stopIfThinking && thinking) {
      thoughtAnyway = true;
      stop.abort();
      return;
    }
    // Visible text changes go out immediately; thinking progress at most ~4×/s.
    const changed = next.text !== last.text || next.thinking !== last.thinking;
    if (changed || (thinking && Date.now() - lastSent > 250)) {
      last = next;
      lastSent = Date.now();
      onUpdate?.(next);
    }
  };

  try {
    for await (const chunk of res.body) {
      buf += decoder.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0 && !thoughtAnyway) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line.startsWith('data:')) handle(line.slice(5).trim());
      }
      if (thoughtAnyway) break;
    }
  } catch (err) {
    if (signal?.aborted) throw err;
    if (thoughtAnyway) return { text: '', toolCalls: [], finishReason: null, reasoningChars, thoughtAnyway };
    if (err.name === 'AbortError') throw err;
    const partial = splitThinking(raw).text.trim();
    const e = err.status ? err : httpError(502, `${name} stopped responding in the middle of an answer. Is it still running?`);
    throw Object.assign(e, { partial });
  }
  if (thoughtAnyway) return { text: '', toolCalls: [], finishReason: null, reasoningChars, thoughtAnyway };
  if (buf.trim().startsWith('data:')) handle(buf.trim().slice(5).trim());
  const text = splitThinking(raw).text.trim();
  const toolCalls = calls.filter(c => c?.name).map((c, i) => ({ id: c.id || `call_${i + 1}`, name: c.name, arguments: c.arguments }));
  const inline = [...raw.matchAll(/<think>([\s\S]*?)(?:<\/think>|$)/g)].map(m => m[1]).join('\n');
  const thoughts = (reasoning + inline).slice(0, 100000);
  onUpdate?.({ text, thinking: false, reasoning: thoughts, reasoningChars: reasoningChars + inline.length });
  return { text, toolCalls, finishReason, reasoning: thoughts, reasoningChars: reasoningChars + inline.length, thoughtAnyway };
}
