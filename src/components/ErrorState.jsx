import { AlertTriangle, RefreshCw } from 'lucide-react';

const ErrorState = ({ message, onRetry }) => (
  <div className="py-10 flex flex-col items-center text-center gap-3 bg-red-50 dark:bg-red-900/20 border border-red-100 dark:border-red-800 rounded-xl px-4">
    <AlertTriangle className="text-red-500" size={28} />
    <p className="text-sm font-medium text-red-600 dark:text-red-400">{message}</p>
    {onRetry && (
      <button
        onClick={onRetry}
        className="px-4 py-2 bg-red-500 hover:bg-red-600 text-white rounded-xl text-sm font-semibold transition-colors flex items-center gap-2"
      >
        <RefreshCw size={14} /> Retry
      </button>
    )}
  </div>
);

export default ErrorState;
