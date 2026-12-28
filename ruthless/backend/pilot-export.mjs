// Source text is quoted, never interpreted: it cannot add headings, links, images or HTML.
const inline = value => value.replace(/\s*[\r\n]+\s*/g, ' ').replace(/([\\`*_[\]<>#|&~])/g, '\\$1');
const block = value => value.split(/\r?\n/).map(line => inline(line).replace(/^(\s*)([-+=]|\d+[.)])/, '$1\\$2')).join('  \n');
const address = url => url ? `<${url.replace(/[<>\s]/g, encodeURIComponent)}>` : 'none';
const origin = item => `${inline(item.basis)}, group ${inline(item.group)}.${item.note ? ' ' + inline(item.note) : ''}`;

// What Ray itself said about a record that came from a file.
const FIELD_NAMES = {title:'title', publisher:'publisher', url:'source address', reportedAt:'report date', language:'language', locator:'excerpt location',
  accessNote:'access note and publisher time', excerpt:'excerpt', synthetic:'made-up label', originGroup:'source group', originBasis:'origin basis', originNote:'origin note',
  supersedesExternalRecordId:'earlier record', revisionNote:'revision note'};
const plain = value => value === '' ? 'none' : inline(String(value));
function checkLines(file, item) {
  if (item.intake.method !== 'file') return [];
  const checks = (file.liveChecks ?? []).filter(check => check.evidenceId === item.id);
  if (!checks.length) return ['- Live Ray check: none. The origin is only what the file states, not a confirmed official or independent source.'];
  return checks.flatMap(check => {
    const stamp = `(${inline(check.by.name)}, ${check.at}${file.approval && check.at > file.approval.at ? ', after this approval' : ''})`;
    return check.result === 'confirmed' ? [`- Live Ray check: the source details match what Ray lists. ${stamp}`] :
      [`- Live Ray check: RAY LISTS DIFFERENT SOURCE DETAILS. Review before relying on this record. ${stamp}`,
        ...check.differences.map(name => `  - ${FIELD_NAMES[name]}: file ${plain(item.original[name])}; Ray ${plain(check.record[name])}`)];
  });
}

export function exportMarkdown(file) {
  const {brief, approval} = file;
  return [
    `# ${inline(brief.title)}`, '', `**${file.label}**`, '',
    ...(file.case.training ? ['**TRAINING CASE: made-up records**', ''] : []),
    `- Case: ${file.case.id}`, `- Content SHA-256: ${file.contentSha256}`,
    approval ? `- Approved by: ${inline(approval.by.name)}, ${approval.at} (submission ${approval.submissionId})` : `- Review status: ${file.reviewStatus}`,
    `- Case when exported: ${file.caseAtExport.state}, newest revision ${file.caseAtExport.newestRevision}`,
    `- Exported by: ${inline(file.exportedBy.name)}, ${file.exportedAt}`, '',
    '## Question', '', block(brief.question), '',
    '## Findings', '', ...(brief.findings.length ? brief.findings.map((finding, index) => `${index + 1}. ${inline(finding.text)} (${
      finding.citations.map(item => `${item.evidenceId}, ${item.relation}`).join('; ') || 'no citation'})`) : ['None yet.']), '',
    '## Judgment', '', `${brief.judgment.trim() ? block(brief.judgment) : 'None yet.'} Confidence: ${brief.confidence}.`, '',
    '## Uncertainty', '', brief.uncertainty.trim() ? block(brief.uncertainty) : 'None stated yet.', '',
    '## Evidence', ...(file.evidence.length ? file.evidence.flatMap(item => ['',
      `### ${item.id}: ${inline(item.original.title)}`, '',
      `- Publisher: ${inline(item.original.publisher)}`, `- Source: ${address(item.original.url)}`, `- Record ID: ${item.original.externalRecordId}`,
      `- Report date: ${item.original.reportedAt}. Recorded: ${item.original.recordedAt}`, `- Access note: ${inline(item.original.accessNote)}`,
      `- Excerpt from: ${inline(item.original.locator)}`,
      `- Original origin: ${origin({group:item.original.originGroup, basis:item.original.originBasis, note:item.original.originNote})}`,
      ...item.corrections.map(fix => `- Corrected origin: ${origin(fix.to)} Reason: ${inline(fix.reason)} (${inline(fix.by.name)}, ${fix.at})`),
      ...(item.replaces ? [`- Replaces: ${item.replaces}`] : []), ...(item.replacedBy ? [`- Replaced by: ${item.replacedBy}`] : []),
      `- Added by: ${inline(item.intake.by.name)}, ${item.intake.at}, ${item.intake.method === 'ray_feed' ? 'from Ray' : 'from a file'}`, ...checkLines(file, item), '',
      ...item.original.excerpt.split(/\r?\n/).map(line => `> ${inline(line).replace(/^(\s*)([-+=]|\d+[.)])/, '$1\\$2')}`)]) : ['', 'None yet.']), '',
  ].join('\n');
}
export function exportName(file, format) {
  return `${file.case.id}-r${file.revision}-${file.status === 'approved' ? 'approved' : 'NOT-APPROVED'}.${format === 'json' ? 'json' : 'md'}`;
}
