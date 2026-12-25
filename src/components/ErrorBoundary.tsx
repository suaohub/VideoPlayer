import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, Copy, FolderOpen, RefreshCw } from 'lucide-react';
import { api } from '../api';
import './ErrorBoundary.css';

interface ErrorBoundaryProps {
  children: ReactNode;
  scope?: 'app' | 'panel';
  title?: string;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  componentStack: string;
  copied: boolean;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    error: null,
    componentStack: '',
    copied: false,
  };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[ErrorBoundary:${this.props.title ?? this.props.scope ?? 'app'}]`, error, info.componentStack);
    this.setState({ componentStack: info.componentStack ?? '' });
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, error: null, componentStack: '', copied: false });
    this.props.onReset?.();
  };

  private handleReload = (): void => {
    window.location.reload();
  };

  private handleCopy = async (): Promise<void> => {
    const { error, componentStack } = this.state;
    const detail = [
      error ? `${error.name}: ${error.message}` : 'Unknown rendering error',
      error?.stack ?? '',
      componentStack ? `Component Stack:${componentStack}` : '',
    ].filter(Boolean).join('\n\n');
    try {
      await navigator.clipboard.writeText(detail);
      this.setState({ copied: true });
      window.setTimeout(() => this.setState({ copied: false }), 2200);
    } catch {
      // clipboard unavailable
    }
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isApp = (this.props.scope ?? 'app') === 'app';
    const title = this.props.title ?? (isApp ? '界面发生意外错误' : '当前模块加载失败');
    const message = this.state.error?.message || '发生了未预期的渲染异常，其他数据未受影响。';
    const stackText = [this.state.error?.stack, this.state.componentStack].filter(Boolean).join('\n');

    return (
      <div className={`app-error-boundary${isApp ? ' is-app' : ' is-panel'}`} role="alert">
        <div className="app-error-card">
          <div className="app-error-icon" aria-hidden="true">
            <AlertTriangle size={22} />
          </div>
          <h2>{title}</h2>
          <p className="app-error-message">{message}</p>
          <div className="app-error-actions">
            {isApp ? (
              <button type="button" className="app-error-btn is-primary" onClick={this.handleReload}>
                <RefreshCw size={14} />
                <span>重新加载应用</span>
              </button>
            ) : (
              <button type="button" className="app-error-btn is-primary" onClick={this.handleReset}>
                <RefreshCw size={14} />
                <span>重试当前面板</span>
              </button>
            )}
            <button type="button" className="app-error-btn" onClick={() => { void this.handleCopy(); }}>
              <Copy size={14} />
              <span>{this.state.copied ? '已复制错误详情' : '复制错误详情'}</span>
            </button>
            <button type="button" className="app-error-btn" onClick={() => { void api.openLogsDir(); }}>
              <FolderOpen size={14} />
              <span>打开日志目录</span>
            </button>
          </div>
          {stackText && (
            <details className="app-error-details">
              <summary>查看技术堆栈</summary>
              <pre>{stackText}</pre>
            </details>
          )}
        </div>
      </div>
    );
  }
}
