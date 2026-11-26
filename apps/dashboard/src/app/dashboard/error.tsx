'use client';

import { AlertTriangle } from 'lucide-react';

export default function DashboardError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="panel p-10 text-center max-w-xl mx-auto mt-12">
      <AlertTriangle className="text-amber-300 mx-auto mb-4" size={32} />
      <h1 className="text-2xl font-semibold">This view couldn’t load</h1>
      <p className="text-zinc-400 mt-3 mb-6">
        Something went wrong while displaying this page. Try loading it again.
      </p>
      <button className="button-primary" onClick={reset}>
        Try again
      </button>
    </div>
  );
}
