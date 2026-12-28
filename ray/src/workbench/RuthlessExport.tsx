import { useState } from 'react';
import type { SourceUpdate } from '../../shared/updates';
import { createRuthlessBatch, sourceOrigin } from '../../shared/ruthless';

export function RuthlessExport({records, revised}: {records: SourceUpdate[]; revised: boolean}) {
  const [excerpts, setExcerpts] = useState(() => records.map(record => record.title));
  const [allowed, setAllowed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function download() {
    setBusy(true);
    try {
      const batch = await createRuthlessBatch(records.map((record, index) =>
        ({ record, excerpt: excerpts[index] })), allowed);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([JSON.stringify(batch, null, 2)], {type:'application/json'}));
      link.download = 'ray-ruthless-' + new Date().toISOString().slice(0, 10) + '.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      setMessage('Download requested. In RUTHLESS open Document intake → Import from Ray.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not export reports.');
    } finally {
      setBusy(false);
    }
  }

  return <details className="ray-export">
    <summary>Send to RUTHLESS · {records.length}</summary>
    <p className="ray-export-intro">Download selected public excerpts and source details only. Keep the headline or copy an exact passage from the displayed feed summary.</p>
    {records.map((record, index) => <label key={record.id} className="ray-export-item">
      <a href={record.url} target="_blank" rel="noreferrer">{record.publisher} ↗</a>
      <small>Origin: {sourceOrigin(record).basis}. {sourceOrigin(record).note}</small>
      {record.summary && record.summary !== record.title && <small className="ray-export-summary">{record.summary}</small>}
      <textarea rows={2} aria-label={'Excerpt ' + (index + 1)} value={excerpts[index]}
        disabled={busy} onChange={event => {
          setExcerpts(excerpts.map((value, i) => i === index ? event.target.value : value));
          setAllowed(false);
          setMessage('');
        }}/>
    </label>)}
    <label className="ray-export-ack"><input type="checkbox" checked={allowed} disabled={busy}
      onChange={event => setAllowed(event.target.checked)}/> I can retain these excerpts for research.</label>
    <button className="primary-action" disabled={!allowed || busy || revised}
      onClick={() => void download()}>Download RUTHLESS file</button>
    {message && <p className="ray-export-status" role="status">{message}</p>}
  </details>;
}
