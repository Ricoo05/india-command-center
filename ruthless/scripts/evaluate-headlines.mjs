// Measure the headline rules against analyst labels. Labels hold record IDs only, never publisher text.
//
//   node scripts/evaluate-headlines.mjs --feed <file or Ray feed URL> --sheet <new file> [--after <time>]
//     Write a sheet to label. It does not show what the rules say, so the labels stay independent.
//   node scripts/evaluate-headlines.mjs --feed <file or Ray feed URL> --labels <file>
//     Compare the rules with a filled sheet or with evaluation/india-headlines.json.
import {readFile, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {HEADLINE_RULES_VERSION, needsEarlyReview} from '../dist/headline-signals.mjs';

export function scoreHeadlines(headlines, labels) {
  const result = {labelled:0, notInFeed:0, needReview:0, alerts:0, found:0, missed:[], falseAlerts:[]};
  for (const [id, needed] of Object.entries(labels)) {
    if (typeof needed !== 'boolean') throw Error('Label every headline true or false: ' + id);
    const headline = headlines.get(id);
    if (headline === undefined) { result.notInFeed++; continue; }
    const alert = needsEarlyReview(headline);
    result.labelled++;
    if (needed) result.needReview++;
    if (alert) result.alerts++;
    if (needed && alert) result.found++;
    if (needed && !alert) result.missed.push(id);
    if (!needed && alert) result.falseAlerts.push(id);
  }
  return result;
}
// The 95% Wilson interval shows how little a small sample proves.
export function interval(hits, total) {
  if (!total) return null;
  const z = 1.96, p = hits / total, d = 1 + z * z / total;
  const middle = (p + z * z / (2 * total)) / d, half = z / d * Math.sqrt(p * (1 - p) / total + z * z / (4 * total * total));
  return [Math.max(0, middle - half), Math.min(1, middle + half)];
}

async function main() {
  const option = name => { const at = process.argv.indexOf('--' + name); return at < 0 ? undefined : process.argv[at + 1]; };
  const source = option('feed');
  if (!source || !option('labels') === !option('sheet')) throw Error('Pass --feed with either --labels or --sheet.');
  if (/^https?:/.test(source) && !['127.0.0.1', 'localhost'].includes(new URL(source).hostname)) throw Error('Read the feed from a local Ray server or a file.');
  const feed = JSON.parse(/^https?:/.test(source) ? await (await fetch(source)).text() : await readFile(source, 'utf8'));
  const times = new Map(feed.links.map(link => [link.key, link.sourceTime]));
  const headlines = new Map(feed.records.map(row => [row.externalRecordId, row.excerpt]));
  if (option('sheet')) {
    const rows = feed.records.filter(row => !option('after') || Date.parse(times.get(row.externalRecordId)) >= Date.parse(option('after')))
      .map(row => ({id:row.externalRecordId, headline:row.excerpt, needsReview:null})).sort((a, b) => a.id.localeCompare(b.id));
    await writeFile(option('sheet'), JSON.stringify(rows, null, 2), {flag:'wx'});
    return console.log(`${rows.length} headlines to label in ${option('sheet')}`);
  }
  const file = JSON.parse(await readFile(option('labels'), 'utf8'));
  const splits = Array.isArray(file) ? {sheet:{labels:Object.fromEntries(file.map(row => [row.id, row.needsReview]))}} : file.splits;
  console.log('Rules ' + HEADLINE_RULES_VERSION);
  for (const [name, split] of Object.entries(splits)) {
    const r = scoreHeadlines(headlines, split.labels);
    const share = (hits, total) => { const range = interval(hits, total); return range ? `${hits} of ${total} (95% interval ${range.map(v => Math.round(v * 100) + '%').join(' to ')})` : 'none'; };
    console.log(`\n${name}: ${r.labelled} labelled headlines${r.notInFeed ? `, ${r.notInFeed} no longer in this feed` : ''}`);
    if (split.note) console.log('  ' + split.note);
    console.log('  needed review and found: ' + share(r.found, r.needReview));
    console.log('  false alerts: ' + share(r.falseAlerts.length, r.alerts));
    if (process.argv.includes('--errors')) for (const [label, ids] of [['missed', r.missed], ['false alert', r.falseAlerts]]) for (const id of ids) console.log(`  ${label}: ${headlines.get(id)}`);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
