export function notify(message: string, kind: 'error' | 'success' = 'success', id = message) {
  if (typeof window !== 'undefined')
    window.dispatchEvent(new CustomEvent('bot:notice', { detail: { message, kind, id } }));
}
