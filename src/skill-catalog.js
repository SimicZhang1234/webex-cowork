const SKILL_CATALOG = [
  {
    id: 'coding',
    title: 'Coding',
    instructions: [
      'Inspect before editing: use list_files, search_files, and read_file to narrow the change.',
      'Prefer apply_patch for precise edits and write_file for new files or full rewrites.',
      'After changes, run focused verification commands and summarize real outcomes.'
    ]
  },
  {
    id: 'debugging',
    title: 'Debugging',
    instructions: [
      'Reproduce the issue when possible.',
      'Inspect logs and stack traces with search_files, read_file, and exec_command.',
      'Patch the likely root cause, then re-run the narrowest useful verification.'
    ]
  },
  {
    id: 'git-github',
    title: 'Git and GitHub',
    instructions: [
      'Use exec_command for git status, diff, branch, commit, and gh CLI workflows when available.',
      'Do not revert unrelated user changes.',
      'Explain risky repository actions before taking them.'
    ]
  },
  {
    id: 'browser-operator',
    title: 'Browser Operator',
    instructions: [
      'Use browser_open first, then browser_snapshot before clicking or typing.',
      'Operate dashboards and SPAs in small steps and verify each state change.',
      'Use browser_eval only when selectors are insufficient or when DOM state must be inspected directly.'
    ]
  },
  {
    id: 'ops-logs',
    title: 'Ops and Logs',
    instructions: [
      'For crash, CI, or runtime investigations, search logs first and isolate the failing component.',
      'Prefer concise evidence-based conclusions over speculation.',
      'Use shell commands for targeted diagnostics and file tools for artifacts that should be preserved.'
    ]
  }
];

function buildDefaultSkillInstructions() {
  return SKILL_CATALOG.flatMap((skill) => [
    `${skill.title}:`,
    ...skill.instructions.map((line) => `- ${line}`)
  ]).join('\n');
}

module.exports = {
  SKILL_CATALOG,
  buildDefaultSkillInstructions
};
