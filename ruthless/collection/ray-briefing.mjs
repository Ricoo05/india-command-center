import {reportTokens} from '../dist/report-links.mjs';
import {day, sourceURL} from '../dist/threat-core.mjs';
import {originEstablished, originKey} from '../dist/origin.mjs';

const official = new Set(['rbi', 'sebi']);
export const indiaPublishers = new Set([...official, 'the-hindu', 'indian-express']);
const maxCompared = 800;
const maxPairs = 20;

function publishedTime(link, reportedAt) {
  if (link?.timeKind === 'date' && link.sourceTime === reportedAt) {
    return {kind:'date', value:reportedAt};
  }
  if (['published', 'updated'].includes(link?.timeKind) &&
      typeof link.sourceTime === 'string' && Number.isFinite(Date.parse(link.sourceTime))) {
    const instant = new Date(link.sourceTime).toISOString();
    if (instant === link.sourceTime && instant.slice(0, 10) === reportedAt) {
      return {kind:link.timeKind, value:instant};
    }
  }
  return {kind:'date', value:reportedAt};
}

// A read-only briefing over the existing feed. Similar headlines are leads
// for a reviewer to open side by side. They don't establish corroboration.
export function buildRayBriefing(feed) {
  const links = new Map(feed.links.map(link => [link?.key, link]));
  const health = new Map(feed.sources.map(source => [source?.id, source]));
  const rows = new Map();
  const origins = new Map(feed.records.map(row => [row?.externalRecordId, row]));
  let excluded = 0;
  for (const row of feed.records) {
    try {
      const link = links.get(row.externalRecordId);
      const publisherId = link?.publisherId ?? row.originGroup;
      if (!indiaPublishers.has(publisherId) || row.synthetic !== false ||
          typeof row.externalRecordId !== 'string' || !/^ray-[a-f0-9]{40}$/.test(row.externalRecordId) ||
          typeof row.excerpt !== 'string' || !row.excerpt.trim() || row.excerpt.length > 400 ||
          typeof row.publisher !== 'string' || !row.publisher.trim() || row.publisher.length > 150) throw Error();
      const url = sourceURL(row.url);
      if (!url) throw Error();
      if (rows.has(row.externalRecordId)) throw Error();
      const date = day(row.reportedAt);
      const source = health.get(publisherId);
      const citation = {
        recordId:row.externalRecordId, publisherId, publisher:row.publisher,
        sourceType:official.has(publisherId)?'official':'newsroom', url, headline:row.excerpt,
        sourceTime:publishedTime(link, date),
        feedStatus:['OK','STALE','OFFLINE'].includes(source?.status)?source.status:'UNKNOWN',
        feedRetrievedAt:typeof source?.retrievedAt==='string' &&
          Number.isFinite(Date.parse(source.retrievedAt))?source.retrievedAt:null,
        rayReportId:typeof link?.id==='string' && /^[a-f0-9]{24}$/.test(link.id)?link.id:null,
      };
      rows.set(citation.recordId, citation);
    } catch {
      excluded++;
    }
  }

  // Compare dates first, then preserve input order for records on that day.
  // A date-only label supplies no ordering within the day.
  const citations = [...rows.values()].sort((a,b) =>
    b.sourceTime.value.slice(0,10).localeCompare(a.sourceTime.value.slice(0,10)));
  const compared = citations.slice(0, maxCompared);
  const terms = compared.map(item => new Set(reportTokens(item.headline)));
  const pairs = [];
  for (let i = 0; i < compared.length; i++) {
    for (let j = i + 1; j < compared.length; j++) {
      const left = compared[i], right = compared[j];
      if (left.publisherId === right.publisherId || left.url === right.url) continue;
      const days = (Date.parse(left.sourceTime.value.slice(0,10)) -
        Date.parse(right.sourceTime.value.slice(0,10))) / 86400000;
      if (days > 2) break;
      const shared = [...terms[i]].filter(term => terms[j].has(term)).sort();
      if (shared.length < 4) continue;
      const similarity = 2 * shared.length / (terms[i].size + terms[j].size);
      if (similarity < 0.65) continue;
      const [a, b] = [origins.get(left.recordId), origins.get(right.recordId)];
      pairs.push({leftRecordId:left.recordId, rightRecordId:right.recordId, sharedTerms:shared,
        sharedOrigin:originEstablished(a) && originEstablished(b) && originKey(a) === originKey(b) ? a.originGroup : null,
        similarity:Number(similarity.toFixed(3)), daysApart:days});
    }
  }
  pairs.sort((a,b) => b.similarity - a.similarity || a.daysApart - b.daysApart ||
    a.leftRecordId.localeCompare(b.leftRecordId) || a.rightRecordId.localeCompare(b.rightRecordId));
  const repeatedCoverageLeads = pairs.slice(0, maxPairs);
  const citedIds = new Set(repeatedCoverageLeads.flatMap(pair=>[pair.leftRecordId,pair.rightRecordId]));
  return {
    format:'ruthless-ray-briefing-v1', scope:'india',
    sourceCounts:{official:citations.filter(row=>row.sourceType==='official').length,
      newsroom:citations.filter(row=>row.sourceType==='newsroom').length},
    indexStatus:['OK','PARTIAL','OFFLINE','PENDING'].includes(feed.news.status)?feed.news.status:'UNKNOWN',
    excluded, compared:compared.length, totalPairs:pairs.length,
    repeatedCoverageLeads,
    citations:citations.filter(row=>citedIds.has(row.recordId)),
    method:{kind:'headline_token_dice', minimumSharedTerms:4, minimumSimilarity:0.65,
      maximumDateGapDays:2, maxCompared, maxPairs},
    interpretation:'Review both original headlines and underlying sources. Shared wording can reflect syndication or unrelated stories. Similarity measures wording overlap. Independence and incident details require analyst review.',
  };
}
