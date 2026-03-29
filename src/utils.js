const path = require('path');

function isoNow() {
  return new Date().toISOString();
}

function truncate(value, maxLength = 180) {
  if (!value) {
    return '';
  }
  return value.length <= maxLength ? value : `${value.slice(0, Math.max(0, maxLength - 3))}...`;
}

function normalizeForCompare(value) {
  return path.resolve(value).replace(/[\\/]+/g, path.sep).toLowerCase();
}

function isWithinRoots(candidatePath, roots) {
  if (!roots || roots.length === 0) {
    return true;
  }

  const normalizedCandidate = normalizeForCompare(candidatePath);

  return roots.some((root) => {
    const normalizedRoot = normalizeForCompare(root);
    return normalizedCandidate === normalizedRoot || normalizedCandidate.startsWith(`${normalizedRoot}${path.sep}`);
  });
}

function sanitizeMultilineList(textOrList) {
  if (Array.isArray(textOrList)) {
    return textOrList
      .map((item) => String(item).trim())
      .filter(Boolean);
  }

  if (typeof textOrList !== 'string') {
    return [];
  }

  return textOrList
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function toSafeTitle(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) {
    return 'New Thread';
  }
  return truncate(clean, 44);
}

function commandLine(command, args = []) {
  return [command, ...args].filter(Boolean).join(' ');
}

module.exports = {
  commandLine,
  isoNow,
  isWithinRoots,
  sanitizeMultilineList,
  toSafeTitle,
  truncate
};
