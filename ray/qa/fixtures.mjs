/* global Response, Buffer, URL */
// TEST-ONLY upstream replies for the handoff check. None of this is evidence.
// Dates are relative to the run so the 14-day window and the date order always hold.
import { strToU8, zipSync } from 'fflate';

const hour = 3_600_000, quarter = hour / 4;
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function fixtures(now = Date.now()) {
  const yesterday = new Date(now + 5.5 * hour - 24 * hour).toISOString().slice(0, 10);
  const [year, month, day] = yesterday.split('-');
  const rbiStamp = `${day} ${months[month - 1]} ${year} 17:30:00`;
  const hinduTime = new Date(Math.floor((now - 30 * hour) / 1000) * 1000), expressTime = new Date(hinduTime.getTime() - 2 * hour);
  return {
    rbi: { group: 'rbi', primary: true, title: 'Test fixture: RBI announces ₹25,000 crore auction result', summary: 'Test fixture release text.',
      link: 'https://www.rbi.org.in/scripts/fixture.aspx?prid=1', pubDate: rbiStamp, reportedAt: yesterday, stamp: `${yesterday} · Date only · Feed stamp ${rbiStamp}` },
    hindu: { group: 'the-hindu', primary: false, title: 'Test fixture: port reopens after storm — बंदरगाह फिर खुला', summary: 'Test fixture summary. Officials said operations resumed at noon.',
      link: 'https://www.thehindu.com/news/national/fixture/article1.ece', feedLink: 'https://www.thehindu.com/news/national/fixture/article1.ece?utm_source=rss#top',
      pubDate: hinduTime.toUTCString(), reportedAt: hinduTime.toISOString().slice(0, 10), stamp: 'Published · ' + hinduTime.toISOString() },
    express: { group: 'indian-express', primary: false, title: 'Test fixture: state cabinet clears water project', summary: 'Test fixture summary. Work is due to start in March.',
      quote: 'Work is due to start in March.', link: 'https://indianexpress.com/article/india/fixture-1/',
      pubDate: expressTime.toUTCString(), reportedAt: expressTime.toISOString().slice(0, 10), stamp: 'Published · ' + expressTime.toISOString() },
    // One agency story carried by two publishers, for the headline comparison and origin checks.
    pair: ['https://www.thehindu.com/news/national/fixture/article9.ece', 'https://indianexpress.com/article/india/fixture-9/'].map((link, i) => ({
      group: 'pti', byline: ['PTI', 'Press Trust of India'][i], title: 'Test fixture: coastal rail services resume after flood repairs' + ['', ' finish'][i],
      summary: '', link, pubDate: [hinduTime, expressTime][i].toUTCString(), reportedAt: [hinduTime, expressTime][i].toISOString().slice(0, 10) })),
    leads: { india: 'https://news.example.org/india-lead', overseas: 'https://news.example.org/overseas-lead' },
  };
}

export function fixtureFetch(data) {
  const xml = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const rss = (...items) => new Response('<rss xmlns:dc="http://purl.org/dc/elements/1.1/"><channel>' + items.map(item => `<item><title>${xml(item.title)}</title><description>${xml(item.summary)}</description>` +
    `<link>${xml(item.feedLink ?? item.link)}</link><pubDate>${item.pubDate}</pubDate>${item.byline ? `<dc:creator>${xml(item.byline)}</dc:creator>` : ''}</item>`).join('') + '</channel></rss>');
  const digits = time => new Date(time).toISOString().slice(0, 19).replace(/\D/g, '');
  const gdelt = url => {
    const latest = Math.floor(Date.now() / quarter) * quarter, file = url.pathname.split('/').at(-1), translated = file.includes('translation');
    if (file.startsWith('lastupdate')) return new Response(`1 x ${digits(latest)}${translated ? '.translation' : ''}.export.CSV.zip`);
    const stamp = file.slice(0, 14);
    const row = (id, tag, link) => Object.assign(Array(61).fill(''), { 0: id, 1: stamp.slice(0, 8), 26: '141', 28: '14', 51: '4', 52: 'Test fixture place, ' + tag, 53: tag, 56: '19.07', 57: '72.87', 59: stamp, 60: link }).join('\t');
    const rows = !translated && stamp === digits(latest) ? [row('101', 'IN', data.leads.india), row('102', 'US', data.leads.overseas)] : [];
    return new Response(Buffer.from(zipSync({ [file.slice(0, -4)]: strToU8(rows.join('\n')) })));
  };
  const hosts = { 'www.rbi.org.in': () => rss(data.rbi), 'www.sebi.gov.in': () => rss(), 'www.thehindu.com': () => rss(data.hindu, data.pair[0]), 'indianexpress.com': () => rss(data.express, data.pair[1]), 'data.gdeltproject.org': gdelt };
  return async input => {
    const url = new URL(String(input));
    return hosts[url.hostname]?.(url) ?? new Response(null, { status: 503 });
  };
}
