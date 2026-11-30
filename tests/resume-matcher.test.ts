import { describe, expect, it } from 'vitest';
import { analyzeResumeText, rankJobsForResume } from '../src/server/services/resume-matcher.js';
import { extractResumeText } from '../src/server/services/resume-parser.js';
import type { JobRecord } from '../src/shared/types.js';

function makeJob(overrides: Partial<JobRecord>): JobRecord {
  return {
    id: '1',
    dedupeHash: 'hash',
    source: 'glints',
    sourceUrl: 'https://example.com',
    title: 'Software Engineer',
    company: 'Acme',
    companyNormalized: 'acme',
    locationRaw: 'Jakarta',
    city: 'Jakarta',
    country: 'Indonesia',
    workMode: 'hybrid',
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    description: '',
    tags: [],
    postedAt: null,
    scrapedAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString(),
    legitScore: 85,
    legitSignals: [],
    isStale: false,
    ...overrides,
  };
}

describe('analyzeResumeText', () => {
  it('extracts normalized skills and suggests relevant roles from a resume', () => {
    const cv = `
      Budi Santoso — Frontend Developer
      Experience: 4 years building web apps with ReactJS, TypeScript, Tailwind CSS, Next.js, and Git.
      Familiar with REST API and Figma.
    `;
    const result = analyzeResumeText(cv, 'budi-cv.pdf');
    expect(result.extractedSkills).toContain('React');
    expect(result.extractedSkills).toContain('TypeScript');
    expect(result.extractedSkills).toContain('Tailwind CSS');
    expect(result.suggestedRoles.some((r) => /frontend/i.test(r))).toBe(true);
  });

  it('extracts Indonesian finance/accounting skills and roles', () => {
    const cv = `
      Siti Rahma — Staff Akuntansi & Finance
      Menguasai Microsoft Excel, Accurate, Pajak (Brevet A/B), Jurnal Umum, Laporan Keuangan, dan SAP.
    `;
    const result = analyzeResumeText(cv, 'siti-cv.docx');
    expect(result.extractedSkills).toContain('Excel');
    expect(result.extractedSkills).toContain('Accounting');
    expect(result.extractedSkills).toContain('Taxation');
    expect(result.suggestedRoles.some((r) => /account|finance/i.test(r))).toBe(true);
  });
});

describe('rankJobsForResume', () => {
  it('ranks closely matching jobs higher and reports matched vs missing skills', () => {
    const resumeText = 'Frontend Developer skilled in React, TypeScript, Tailwind CSS, Git';
    const analysis = analyzeResumeText(resumeText, 'cv.txt');

    const frontendJob = makeJob({
      id: 'fe',
      title: 'Frontend Developer',
      description: 'Looking for React, TypeScript, Tailwind CSS, and GraphQL experience.',
      tags: ['React', 'TypeScript', 'GraphQL'],
    });
    const financeJob = makeJob({
      id: 'fin',
      title: 'Tax Accountant',
      description: 'Handle Brevet A/B, Accurate, SAP, and financial statements.',
      tags: ['Accounting', 'Taxation'],
    });

    const ranked = rankJobsForResume([financeJob, frontendJob], {
      rawText: analysis.rawText,
      skills: analysis.extractedSkills,
      roles: analysis.suggestedRoles,
    });

    expect(ranked[0]?.id).toBe('fe');
    expect(ranked[0]?.matchScore).toBeGreaterThan(ranked[1]?.matchScore ?? 0);
    expect(ranked[0]?.matchedSkills).toContain('React');
    expect(ranked[0]?.missingSkills).toContain('GraphQL');
  });

  it('deduplicates job skills case-insensitively while preferring canonical skill names', () => {
    const job = makeJob({
      id: 'dedupe',
      title: 'Frontend Engineer',
      description: 'Building apps with React and modern tooling.',
      tags: ['react', 'typescript'],
    });

    const ranked = rankJobsForResume([job], {
      rawText: 'Frontend Engineer experienced with React and TypeScript',
      skills: ['React', 'TypeScript'],
      roles: ['Frontend Developer'],
    });

    const matched = ranked[0]?.matchedSkills ?? [];
    expect(matched.filter((s) => s.toLowerCase() === 'react')).toEqual(['React']);
    expect(matched.filter((s) => s.toLowerCase() === 'typescript')).toEqual(['TypeScript']);
  });

  it('does not grant the role boost to unrelated titles sharing generic nouns like Developer', () => {
    const backendJob = makeJob({
      id: 'be',
      title: 'Backend Developer',
      description: 'Build services and APIs.',
      tags: ['Node.js'],
    });
    const frontendJob = makeJob({
      id: 'fe',
      title: 'Frontend Developer',
      description: 'Build services and APIs.',
      tags: ['Node.js'],
    });

    const withRole = rankJobsForResume([backendJob, frontendJob], {
      rawText: 'Node.js services and APIs',
      skills: ['Node.js'],
      roles: ['Frontend Developer'],
    });
    const withoutRole = rankJobsForResume([backendJob, frontendJob], {
      rawText: 'Node.js services and APIs',
      skills: ['Node.js'],
      roles: [],
    });

    const beWithRole = withRole.find((j) => j.id === 'be')!.matchScore!;
    const feWithRole = withRole.find((j) => j.id === 'fe')!.matchScore!;
    const beWithoutRole = withoutRole.find((j) => j.id === 'be')!.matchScore!;

    expect(beWithRole).toBe(beWithoutRole);
    expect(feWithRole - beWithRole).toBe(15);
  });
});

describe('extractResumeText', () => {
  it('extracts trimmed UTF-8 text from .txt buffers', async () => {
    const buffer = Buffer.from('  Budi Santoso\nFrontend Developer — React & TypeScript  \n', 'utf8');
    const text = await extractResumeText(buffer, 'resume.txt');
    expect(text).toBe('Budi Santoso\nFrontend Developer — React & TypeScript');
  });

  it('throws a clear error for unsupported file extensions', async () => {
    const buffer = Buffer.from('MZ...', 'utf8');
    await expect(extractResumeText(buffer, 'malware.exe')).rejects.toThrow(
      /unsupported resume format/i
    );
  });
});
