export interface SkillEntry {
  canonical: string;
  patterns: RegExp[];
  cluster: string;
}

export const SKILL_DICTIONARY: readonly SkillEntry[] = [
  // Software & Web
  { canonical: 'JavaScript', patterns: [/\bjavascript\b/i, /\bes6\b/i], cluster: 'frontend' },
  { canonical: 'TypeScript', patterns: [/\btypescript\b/i], cluster: 'frontend' },
  { canonical: 'React', patterns: [/\breact(?:\.?js)?\b/i], cluster: 'frontend' },
  { canonical: 'Next.js', patterns: [/\bnext\.?js\b/i], cluster: 'frontend' },
  { canonical: 'Vue', patterns: [/\bvue(?:\.?js)?\b/i], cluster: 'frontend' },
  { canonical: 'Tailwind CSS', patterns: [/\btailwind(?:\s*css)?\b/i], cluster: 'frontend' },
  { canonical: 'HTML/CSS', patterns: [/\bhtml5?\b/i, /\bcss3?\b/i], cluster: 'frontend' },
  { canonical: 'Node.js', patterns: [/\bnode\.?js\b/i], cluster: 'backend' },
  { canonical: 'Python', patterns: [/\bpython\b/i], cluster: 'backend' },
  { canonical: 'Java', patterns: [/\bjava\b(?!script)/i], cluster: 'backend' },
  { canonical: 'Go', patterns: [/\bgolang\b/i, /\bgo\s+developer\b/i], cluster: 'backend' },
  { canonical: 'PHP', patterns: [/\bphp\b/i, /\blaravel\b/i], cluster: 'backend' },
  { canonical: 'SQL', patterns: [/\bsql\b/i, /\bpostgresql\b/i, /\bmysql\b/i], cluster: 'data' },
  { canonical: 'GraphQL', patterns: [/\bgraphql\b/i], cluster: 'backend' },
  { canonical: 'REST API', patterns: [/\brest(?:ful)?\s*api\b/i], cluster: 'backend' },
  { canonical: 'Docker', patterns: [/\bdocker\b/i, /\bkubernetes\b/i], cluster: 'devops' },
  { canonical: 'AWS', patterns: [/\baws\b/i, /\bamazon web services\b/i], cluster: 'devops' },
  { canonical: 'GCP', patterns: [/\bgcp\b/i, /\bgoogle cloud\b/i], cluster: 'devops' },
  { canonical: 'Git', patterns: [/\bgit\b/i, /\bgithub\b/i, /\bgitlab\b/i], cluster: 'frontend' },
  { canonical: 'Flutter', patterns: [/\bflutter\b/i, /\bdart\b/i], cluster: 'mobile' },
  { canonical: 'React Native', patterns: [/\breact\s+native\b/i], cluster: 'mobile' },
  { canonical: 'QA Testing', patterns: [/\bqa\b/i, /\bplaywright\b/i, /\bselenium\b/i, /\bcypress\b/i], cluster: 'qa' },

  // Data & Analytics
  { canonical: 'Data Analysis', patterns: [/\bdata\s+analy(?:sis|tics)\b/i, /\banalisis data\b/i], cluster: 'data' },
  { canonical: 'Tableau', patterns: [/\btableau\b/i], cluster: 'data' },
  { canonical: 'Power BI', patterns: [/\bpower\s*bi\b/i, /\blooker\b/i], cluster: 'data' },
  { canonical: 'Excel', patterns: [/\bexcel\b/i, /\bspreadsheet\b/i, /\bgoogle sheets\b/i], cluster: 'finance' },
  { canonical: 'Machine Learning', patterns: [/\bmachine learning\b/i, /\bscikit-learn\b/i, /\bpytorch\b/i], cluster: 'data' },

  // Design & Product
  { canonical: 'Figma', patterns: [/\bfigma\b/i], cluster: 'design' },
  { canonical: 'UI/UX Design', patterns: [/\bui\s*\/?\s*ux\b/i, /\buser experience\b/i, /\bwirefram/i], cluster: 'design' },
  { canonical: 'Product Management', patterns: [/\bproduct manag/i, /\broadmap\b/i, /\bprd\b/i, /\bscrum\b/i], cluster: 'product' },
  { canonical: 'Graphic Design', patterns: [/\bphotoshop\b/i, /\billustrator\b/i, /\bcanva\b/i, /\bdesain grafis\b/i], cluster: 'design' },

  // Finance, Accounting & Admin (EN + ID)
  { canonical: 'Accounting', patterns: [/\baccounting\b/i, /\bakuntansi\b/i, /\bjurnal umum\b/i, /\blaporan keuangan\b/i], cluster: 'finance' },
  { canonical: 'Taxation', patterns: [/\btax(?:ation)?\b/i, /\bpajak\b/i, /\bbrevet\b/i, /\bpph\b/i, /\bppn\b/i], cluster: 'finance' },
  { canonical: 'Accurate', patterns: [/\baccurate\b/i, /\bzahir\b/i, /\bjurnal\.id\b/i], cluster: 'finance' },
  { canonical: 'SAP', patterns: [/\bsap\b/i, /\berp\b/i, /\bodoo\b/i], cluster: 'finance' },
  { canonical: 'Administration', patterns: [/\badministration\b/i, /\badministrasi\b/i, /\bdata entry\b/i, /\bfiling\b/i], cluster: 'admin' },

  // Marketing, Sales, HR & Support
  { canonical: 'Digital Marketing', patterns: [/\bdigital marketing\b/i, /\bmeta ads\b/i, /\bgoogle ads\b/i, /\bperformance marketing\b/i], cluster: 'marketing' },
  { canonical: 'SEO', patterns: [/\bseo\b/i, /\bsem\b/i, /\bcontent marketing\b/i], cluster: 'marketing' },
  { canonical: 'Social Media', patterns: [/\bsocial media\b/i, /\bcopywriting\b/i, /\btiktok\b/i], cluster: 'marketing' },
  { canonical: 'Sales / BD', patterns: [/\bbusiness development\b/i, /\baccount executive\b/i, /\bb2b sales\b/i, /\bcrm\b/i], cluster: 'sales' },
  { canonical: 'Human Resources', patterns: [/\brecruitment\b/i, /\bhuman resources\b/i, /\bhrga\b/i, /\bpayroll\b/i, /\bbpjs\b/i], cluster: 'hr' },
  { canonical: 'Customer Support', patterns: [/\bcustomer service\b/i, /\bcustomer support\b/i, /\bzendesk\b/i, /\bhelpdesk\b/i], cluster: 'support' },
];

export const ROLE_PATTERNS: Array<{ role: string; pattern: RegExp; cluster: string }> = [
  { role: 'Frontend Developer', pattern: /\bfront[- ]?end\b/i, cluster: 'frontend' },
  { role: 'Backend Engineer', pattern: /\bback[- ]?end\b/i, cluster: 'backend' },
  { role: 'Full Stack Developer', pattern: /\bfull[- ]?stack\b/i, cluster: 'backend' },
  { role: 'Software Engineer', pattern: /\bsoftware\s+(?:engineer|developer)\b/i, cluster: 'backend' },
  { role: 'Mobile Developer', pattern: /\b(?:mobile|flutter|android|ios)\s+developer\b/i, cluster: 'mobile' },
  { role: 'QA Engineer', pattern: /\b(?:qa|quality assurance|test)\s+engineer\b/i, cluster: 'qa' },
  { role: 'Data Analyst', pattern: /\bdata\s+analyst\b/i, cluster: 'data' },
  { role: 'Data Engineer', pattern: /\bdata\s+engineer\b/i, cluster: 'data' },
  { role: 'UI/UX Designer', pattern: /\bui\s*\/?\s*ux\s+designer\b/i, cluster: 'design' },
  { role: 'Product Manager', pattern: /\bproduct\s+manager\b/i, cluster: 'product' },
  { role: 'Accounting & Finance', pattern: /\b(?:accountant|accounting|finance|akuntansi|pajak)\b/i, cluster: 'finance' },
  { role: 'Admin Operations', pattern: /\b(?:admin(?:istration)?|operations?\s+staff|administrasi)\b/i, cluster: 'admin' },
  { role: 'Digital Marketing', pattern: /\b(?:digital\s+marketing|social\s+media|seo\s+specialist)\b/i, cluster: 'marketing' },
  { role: 'Business Development', pattern: /\b(?:business\s+development|sales|account\s+executive)\b/i, cluster: 'sales' },
  { role: 'HR / Recruiter', pattern: /\b(?:hr|human\s+resources|recruiter|talent\s+acquisition|hrga)\b/i, cluster: 'hr' },
  { role: 'Customer Support', pattern: /\b(?:customer\s+(?:service|support|success))\b/i, cluster: 'support' },
];

export const CLUSTER_DEFAULT_ROLE: Record<string, string> = {
  frontend: 'Frontend Developer',
  backend: 'Software Engineer',
  data: 'Data Analyst',
  devops: 'DevOps Engineer',
  mobile: 'Mobile Developer',
  qa: 'QA Engineer',
  design: 'UI/UX Designer',
  product: 'Product Manager',
  finance: 'Accounting & Finance',
  admin: 'Admin Operations',
  marketing: 'Digital Marketing',
  sales: 'Business Development',
  hr: 'HR / Recruiter',
  support: 'Customer Support',
};
