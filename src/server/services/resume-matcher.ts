import type { JobRecord, ResumeAnalysis } from '../../shared/types.js';
import { CLUSTER_DEFAULT_ROLE, ROLE_PATTERNS, SKILL_DICTIONARY } from './skill-dictionary.js';

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'will', 'your', 'are', 'you',
  'our', 'not', 'but', 'all', 'can', 'has', 'was', 'were', 'been', 'more', 'into', 'than',
  'yang', 'dan', 'untuk', 'dengan', 'dari', 'atau', 'pada', 'dalam', 'akan', 'kami', 'anda',
]);

const GENERIC_ROLE_WORDS = new Set([
  'developer', 'engineer', 'manager', 'staff', 'specialist', 'associate',
  'lead', 'senior', 'junior', 'and',
]);

export function extractSkillsFromText(text: string): string[] {
  const found: string[] = [];
  for (const entry of SKILL_DICTIONARY) {
    if (entry.patterns.some((p) => p.test(text))) {
      found.push(entry.canonical);
    }
  }
  return found;
}

export function analyzeResumeText(rawText: string, filename: string): ResumeAnalysis {
  const cleaned = rawText.replace(/\s+/g, ' ').trim();
  const extractedSkills = extractSkillsFromText(cleaned);

  const suggested = new Set<string>();
  const topSection = cleaned.slice(0, 1200);
  for (const rp of ROLE_PATTERNS) {
    if (rp.pattern.test(topSection)) {
      suggested.add(rp.role);
    }
  }

  // Fallback / supplement from dominant skill clusters
  const clusterCounts = new Map<string, number>();
  for (const entry of SKILL_DICTIONARY) {
    if (extractedSkills.includes(entry.canonical)) {
      clusterCounts.set(entry.cluster, (clusterCounts.get(entry.cluster) ?? 0) + 1);
    }
  }
  const topClusters = [...clusterCounts.entries()].sort((a, b) => b[1] - a[1]);
  for (const [cluster] of topClusters) {
    const role = CLUSTER_DEFAULT_ROLE[cluster];
    if (role && suggested.size < 5) {
      suggested.add(role);
    }
  }

  return {
    filename,
    extractedSkills,
    suggestedRoles: [...suggested].slice(0, 5),
    rawText: cleaned,
  };
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9+#.\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

function termFreq(tokens: string[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const t of tokens) map.set(t, (map.get(t) ?? 0) + 1);
  return map;
}

export function rankJobsForResume(
  jobs: JobRecord[],
  input: { rawText: string; skills: string[]; roles: string[] }
): JobRecord[] {
  if (jobs.length === 0) return [];

  const resumeTokens = tokenize(input.rawText);
  const resumeTf = termFreq(resumeTokens);
  const resumeSkillSet = new Set(input.skills.map((s) => s.toLowerCase()));

  // Compute IDF across the job corpus + resume
  const jobDocs = jobs.map((j) => tokenize(`${j.title} ${j.tags.join(' ')} ${j.description}`));
  const docFreq = new Map<string, number>();
  const allDocs = [resumeTokens, ...jobDocs];
  for (const doc of allDocs) {
    for (const uniq of new Set(doc)) {
      docFreq.set(uniq, (docFreq.get(uniq) ?? 0) + 1);
    }
  }
  const N = allDocs.length;
  const idf = (term: string) => Math.log((N + 1) / ((docFreq.get(term) ?? 0) + 1)) + 1;

  const resumeVec = new Map<string, number>();
  let resumeNormSq = 0;
  for (const [term, tf] of resumeTf) {
    const w = tf * idf(term);
    resumeVec.set(term, w);
    resumeNormSq += w * w;
  }
  const resumeNorm = Math.sqrt(resumeNormSq) || 1;

  const scored = jobs.map((job, idx) => {
    const jobText = `${job.title} ${job.tags.join(' ')} ${job.description}`;
    const jobSkillsMap = new Map<string, string>();
    for (const skill of extractSkillsFromText(jobText)) {
      const key = skill.toLowerCase();
      if (!jobSkillsMap.has(key)) jobSkillsMap.set(key, skill);
    }
    for (const tag of job.tags) {
      const trimmed = tag.trim();
      if (trimmed.length > 1 && trimmed.length <= 25) {
        const key = trimmed.toLowerCase();
        if (!jobSkillsMap.has(key)) jobSkillsMap.set(key, trimmed);
      }
    }
    const jobSkills = Array.from(jobSkillsMap.values());

    const matchedSkills: string[] = [];
    const missingSkills: string[] = [];
    for (const skill of jobSkills) {
      if (resumeSkillSet.has(skill.toLowerCase())) {
        matchedSkills.push(skill);
      } else {
        missingSkills.push(skill);
      }
    }

    // 55% skill overlap (recall against job requirements, smoothed)
    const skillRatio =
      jobSkills.length > 0
        ? matchedSkills.length / Math.max(1, Math.min(jobSkills.length, 8))
        : 0;
    const skillScore = Math.min(1, skillRatio) * 55;

    // 30% TF-IDF cosine similarity
    const jobTf = termFreq(jobDocs[idx] ?? []);
    let dot = 0;
    let jobNormSq = 0;
    for (const [term, tf] of jobTf) {
      const w = tf * idf(term);
      jobNormSq += w * w;
      const rw = resumeVec.get(term);
      if (rw) dot += w * rw;
    }
    const cosine = dot / (resumeNorm * (Math.sqrt(jobNormSq) || 1));
    const tfidfScore = Math.min(1, cosine * 2.5) * 30;

    // 15% role title match boost
    const titleLower = job.title.toLowerCase();
    const roleHit = input.roles.some((role) => {
      const rLower = role.trim().toLowerCase();
      if (!rLower) return false;
      if (titleLower.includes(rLower)) return true;
      const words = rLower
        .split(/\s+/)
        .filter((w) => w.length > 2 && !GENERIC_ROLE_WORDS.has(w));
      return words.length > 0 && words.every((w) => titleLower.includes(w));
    });
    const roleScore = roleHit ? 15 : 0;

    const matchScore = Math.max(0, Math.min(100, Math.round(skillScore + tfidfScore + roleScore)));
    return {
      ...job,
      matchScore,
      matchedSkills: matchedSkills.slice(0, 8),
      missingSkills: missingSkills.slice(0, 6),
    };
  });

  return scored.sort((a, b) => (b.matchScore ?? 0) - (a.matchScore ?? 0) || b.legitScore - a.legitScore);
}
