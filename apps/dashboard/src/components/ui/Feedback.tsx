'use client';

import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';
export { notify } from '@/lib/notifications';

export function Feedback() {
  const [notices, setNotices] = useState<Array<{ id: string; message: string; kind: string }>>([]);
  useEffect(() => {
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    function receive(event: Event) {
      const notice = (event as CustomEvent).detail;
      setNotices((prev) => [...prev.filter((item) => item.id !== notice.id), notice].slice(-3));
      clearTimeout(timers.get(notice.id));
      timers.set(
        notice.id,
        setTimeout(
          () => {
            setNotices((prev) => prev.filter((item) => item.id !== notice.id));
            timers.delete(notice.id);
          },
          notice.kind === 'error' ? 10000 : 4500
        )
      );
    }
    window.addEventListener('bot:notice', receive);
    return () => {
      window.removeEventListener('bot:notice', receive);
      timers.forEach(clearTimeout);
    };
  }, []);
  return (
    <div className="notice-stack" aria-live="polite" aria-atomic="false">
      {notices.map((notice) => (
        <div
          key={notice.id}
          role={notice.kind === 'error' ? 'alert' : 'status'}
          className={`notice ${notice.kind}`}
        >
          {notice.kind === 'error' ? <AlertCircle size={19} /> : <CheckCircle2 size={19} />}
          <span>{notice.message}</span>
          <button
            aria-label="Dismiss notification"
            onClick={() => setNotices((prev) => prev.filter((item) => item.id !== notice.id))}
          >
            <X size={16} />
          </button>
        </div>
      ))}
    </div>
  );
}
