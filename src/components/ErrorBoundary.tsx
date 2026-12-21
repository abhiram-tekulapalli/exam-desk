import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    let msg = error.message || 'An unexpected error occurred.';
    try {
      const parsed = JSON.parse(msg) as { error?: string; operationType?: string; path?: string };
      if (parsed && parsed.error) {
        msg = `${parsed.error}${parsed.path ? ` (${parsed.operationType} on ${parsed.path})` : ''}`;
      }
    } catch {
      // Plain error message
    }
    return { hasError: true, message: msg };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-white text-neutral-950 flex items-center justify-center p-6">
          <div className="w-full max-w-lg border border-neutral-200 p-8 bg-white">
            <p className="text-xs font-mono text-neutral-500 mb-2">Application Error</p>
            <h1 className="text-xl font-semibold tracking-tight mb-3">
              Something interrupted this session
            </h1>
            <p className="text-sm text-neutral-600 mb-6 break-words">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-sm font-medium bg-neutral-950 text-white hover:bg-neutral-800 transition-colors cursor-pointer"
            >
              Reload ExamDesk
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
