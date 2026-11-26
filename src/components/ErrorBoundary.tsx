import { Component, type ErrorInfo, type ReactNode } from 'react';
import {
  getErrorFallbackText,
  loadErrorFallbackText,
  type ErrorFallbackText,
} from '../i18n/errorFallback';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
  /** Strings for the fallback: resolved from the persisted locale. */
  text: ErrorFallbackText;
}

/**
 * Last-resort guard around the whole app.
 *
 * It sits above the language provider on purpose: a crash inside any provider,
 * hook or panel must still leave a usable screen. Recovery re-mounts the tree
 * from the boundary down (React remounts children when the error is cleared),
 * and a full reload is offered for the deterministic cases.
 *
 * Because it renders above the provider, it cannot use the i18n context: the
 * fallback takes its strings from the locale saved on disk, with the session's
 * already-loaded chunk when there is one, and neutral copy for anything the
 * locale does not carry.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null, text: getErrorFallbackText() };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Keep the details in the console for bug reports; the UI stays calm.
    console.error('[Monolith Hi-Fi] interfaz interrumpida', error, info.componentStack);
    // Cold start: the locale chunk may still have to be resolved.
    void loadErrorFallbackText().then((text) => {
      if (this.state.error) this.setState({ text });
    });
  }

  private handleRetry = (): void => {
    this.setState({ error: null });
  };

  private handleReload = (): void => {
    window.location.reload();
  };

  render(): ReactNode {
    const { error, text } = this.state;
    if (!error) return this.props.children;

    return (
      <div
        dir={text.dir}
        lang={text.lang}
        className="min-h-screen w-full bg-[#0B0C0F] text-[#F3F4F6] flex items-center justify-center p-6"
      >
        <div
          role="alert"
          className="w-full max-w-md rounded-2xl border border-white/10 bg-black/40 p-6 shadow-2xl"
        >
          <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-[#F97316]">
            DSP · SIGNAL LOST
          </p>
          <h1 className="mt-3 font-display text-2xl uppercase tracking-wide">{text.title}</h1>
          <p className="mt-2 text-sm text-neutral-400">{text.message}</p>
          <pre className="mt-4 max-h-32 overflow-auto rounded-lg bg-black/60 p-3 font-mono text-[11px] leading-relaxed text-neutral-400">
            {error.message || String(error)}
          </pre>
          <div className="mt-5 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={this.handleRetry}
              className="rounded-lg bg-[#F97316] px-4 py-2 font-mono text-xs uppercase tracking-widest text-black transition hover:bg-[#FB923C] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F97316]"
            >
              {text.retry}
            </button>
            <button
              type="button"
              onClick={this.handleReload}
              className="rounded-lg border border-white/15 px-4 py-2 font-mono text-xs uppercase tracking-widest text-neutral-300 transition hover:border-white/30 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/40"
            >
              {text.reload}
            </button>
          </div>
        </div>
      </div>
    );
  }
}
