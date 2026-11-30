import { useState } from 'react';
import type { BlockedCompany } from '../../../shared/types.js';

interface BlockedCompaniesViewProps {
  companies: BlockedCompany[];
  onBlock: (displayName: string, reason: string) => Promise<void>;
  onUnblock: (companyNormalized: string) => Promise<void>;
}

export function BlockedCompaniesView({ companies, onBlock, onUnblock }: BlockedCompaniesViewProps) {
  const [name, setName] = useState('');
  const [reason, setReason] = useState('');

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await onBlock(name.trim(), reason.trim());
    setName('');
    setReason('');
  };

  return (
    <div className="p-6 max-w-3xl mx-auto space-y-5 overflow-y-auto flex-1">
      <form onSubmit={(e) => void handleAdd(e)} className="flex flex-wrap gap-2">
        <input
          type="text"
          placeholder="Company name to block"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="flex-1 min-w-48 rounded border px-3 py-2 text-sm"
          style={{ borderColor: 'var(--border-default)', backgroundColor: 'var(--bg-surface)' }}
        />
        <input
          type="text"
          placeholder="Reason (optional)"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="flex-1 min-w-48 rounded border px-3 py-2 text-sm"
          style={{ borderColor: 'var(--border-default)', backgroundColor: 'var(--bg-surface)' }}
        />
        <button
          type="submit"
          className="px-4 py-2 rounded text-sm font-medium cursor-pointer"
          style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--text-inverse)' }}
        >
          Block Company
        </button>
      </form>

      {companies.length === 0 ? (
        <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
          No blocked companies yet.
        </p>
      ) : (
        <div className="space-y-2">
          {companies.map((c) => (
            <div
              key={c.companyNormalized}
              className="p-3.5 rounded border flex items-center justify-between"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-default)' }}
            >
              <div>
                <div className="font-medium text-sm">{c.displayName}</div>
                {c.reason && (
                  <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    {c.reason}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => void onUnblock(c.companyNormalized)}
                className="text-xs underline cursor-pointer"
                style={{ color: 'var(--accent-text)' }}
              >
                Unblock
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
