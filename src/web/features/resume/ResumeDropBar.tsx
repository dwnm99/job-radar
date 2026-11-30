import { useRef } from 'react';
import { FileUp, X, Sparkles } from 'lucide-react';
import type { ResumeAnalysis } from '../../../shared/types.js';

interface ResumeDropBarProps {
  analysis: ResumeAnalysis | null;
  activeRoles: string[];
  uploading: boolean;
  onUploadFile: (file: File) => Promise<void>;
  onToggleRole: (role: string) => void;
  onScrapeForRoles: () => void;
  onClear: () => void;
}

export function ResumeDropBar({
  analysis,
  activeRoles,
  uploading,
  onUploadFile,
  onToggleRole,
  onScrapeForRoles,
  onClear,
}: ResumeDropBarProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFiles = (files: FileList | null) => {
    const file = files?.[0];
    if (file) void onUploadFile(file);
  };

  if (!analysis) {
    return (
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          handleFiles(e.dataTransfer.files);
        }}
        className="inline-flex items-center"
      >
        <input
          ref={inputRef}
          type="file"
          accept=".pdf,.docx,.txt"
          className="hidden"
          onChange={(e) => handleFiles(e.target.files)}
        />
        <button
          type="button"
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded border text-sm font-medium cursor-pointer"
          style={{ borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }}
        >
          <FileUp size={15} />
          {uploading ? 'Parsing Resume...' : 'Drop Resume (PDF/DOCX)'}
        </button>
      </div>
    );
  }

  return (
    <div
      className="px-4 py-2.5 border-b flex flex-wrap items-center gap-2 text-sm"
      style={{ backgroundColor: 'var(--match-bg)', borderColor: 'var(--border-default)' }}
    >
      <span className="font-semibold inline-flex items-center gap-1" style={{ color: 'var(--match-text)' }}>
        <Sparkles size={15} /> Resume active: {analysis.filename}
      </span>

      <div className="flex flex-wrap items-center gap-1.5">
        {analysis.suggestedRoles.map((role) => {
          const active = activeRoles.includes(role);
          return (
            <button
              key={role}
              type="button"
              onClick={() => onToggleRole(role)}
              className="text-xs px-2.5 py-1 rounded-full border cursor-pointer"
              style={{
                backgroundColor: active ? 'var(--accent-primary)' : 'var(--bg-surface)',
                color: active ? 'var(--text-inverse)' : 'var(--text-primary)',
                borderColor: 'var(--border-default)',
              }}
            >
              {role}
            </button>
          );
        })}
      </div>

      <button
        type="button"
        onClick={onScrapeForRoles}
        className="ml-auto text-xs font-medium px-3 py-1.5 rounded cursor-pointer"
        style={{ backgroundColor: 'var(--accent-primary)', color: 'var(--text-inverse)' }}
      >
        Scrape Live for Suggested Roles
      </button>

      <button
        type="button"
        onClick={onClear}
        title="Clear resume"
        className="p-1 rounded cursor-pointer"
        style={{ color: 'var(--text-secondary)' }}
      >
        <X size={16} />
      </button>
    </div>
  );
}
