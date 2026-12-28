import {parseSourceBatch, importSourceBatch} from './source-import.mjs';
import {MAX_BYTES, documentIsCurrent, normalizeSourceDocument, sourceURL} from './threat-core.mjs';
import {RAY_SYSTEM} from './origin.mjs';
import {HEADLINE_EVALUATION, headlineSignals} from './headline-signals.mjs';
import {possibleSameEvents} from './event-match.mjs';
import {feedVerification, verificationIndex} from './verification.mjs';

const recordId = /^ray-[a-f0-9]{40}$/;
const changedNote = 'The publisher changed this headline. The earlier wording is not in this assessment. ';

// A changed headline names the wording before it and says what changed.
export function validRevision(row) {
  return row.supersedesExternalRecordId === '' ? row.revisionNote === '' :
    recordId.test(row.supersedesExternalRecordId) && row.supersedesExternalRecordId !== row.externalRecordId &&
    typeof row.revisionNote === 'string' && !!row.revisionNote.trim();
}

function checkRecord(row) {
  if (row.synthetic !== false || !validRevision(row) ||
      typeof row.externalRecordId !== 'string' || !recordId.test(row.externalRecordId) || !sourceURL(row.url)) {
    throw Error('Select an original Ray public feed export.');
  }
  normalizeSourceDocument({...row, id:'preview'});
  return row;
}

export function parseRayBatch(raw) {
  const batch = parseSourceBatch(raw);
  if (batch.sourceSystem !== RAY_SYSTEM || batch.records.length > 6) throw Error('Expected a Ray export with up to six reports.');
  batch.records.forEach(checkRecord);
  return batch;
}

export function stageRay(workspace, batch, assessmentId, settings) {
  if (!workspace.assessments.some(item => item.id === assessmentId)) throw Error('Choose an assessment.');
  const priorBatches = new Set(workspace.importBatches.filter(item => item.sourceSystem === batch.sourceSystem).map(item => item.id));
  const held = id => workspace.documents.find(doc => priorBatches.has(doc.importBatchId) && doc.externalRecordId === id);
  const plain = note => note.replace(changedNote, '').replace(/ Retrieved [^ ]+\.$/, '');
  const records = batch.records.map(row => {
    // Scope the passage to this assessment. Preserve the first capture across feed refreshes.
    const previous = held(row.externalRecordId);
    if (previous && previous.assessmentId !== assessmentId) throw Error('This passage already belongs to another assessment. Review its existing intake record.');
    const current = {...row, assessmentId};
    if (previous) {
      if (previous.recordedAt <= row.recordedAt && plain(previous.accessNote) === plain(row.accessNote)) {
        current.accessNote = previous.accessNote;
        current.recordedAt = previous.recordedAt;
      }
      // Keep the origin an analyst reviewed and the revision link recorded at import.
      const {originGroup, originBasis, originNote, revisionNote} = previous;
      return {...current, originGroup, originBasis, originNote, revisionNote, supersedesExternalRecordId:
        workspace.documents.find(doc => doc.id === previous.supersedesDocumentId)?.externalRecordId ?? ''};
    }
    if (!row.supersedesExternalRecordId) return current;
    const earlier = held(row.supersedesExternalRecordId);
    if (!earlier || earlier.assessmentId !== assessmentId || !documentIsCurrent(workspace, earlier.id) ||
        earlier.reportedAt > row.reportedAt || earlier.recordedAt > row.recordedAt) {
      return {...current, supersedesExternalRecordId:'', revisionNote:'', accessNote:changedNote + row.accessNote};
    }
    const {originGroup, originBasis, originNote} = earlier;
    return {...current, originGroup, originBasis, originNote};
  });
  return importSourceBatch(workspace, {...batch, records}, settings);
}

export function rayCommand({$, esc, getWorkspace, getSelected, commit, settings}) {
  let pending;
  const dialog = $('ray-dialog');
  function clearPreview() {
    pending = null;
    $('ray-preview').replaceChildren();
    $('ray-error').textContent = '';
    $('ray-ack').checked = false;
    $('ray-stage').disabled = true;
  }
  function preview(batch) {
    const html = batch.records.map(row => `<article class="ray-passage ray-preview-card">
      <p class="small-label">${esc(row.publisher)} · ${esc(row.reportedAt)}</p>
      <h3>${esc(row.title)}</h3>
      ${row.title === row.excerpt ? '' : '<blockquote class="source-excerpt">'+esc(row.excerpt)+'</blockquote>'}
      <p class="muted ray-preview-meta">${esc(row.locator)} · Origin: ${esc(row.originBasis)}${row.originBasis === 'Not established' ? '' : ' ('+esc(row.originGroup)+')'}. ${esc(row.originNote)}</p>
      ${row.supersedesExternalRecordId ? '<p class="notice">'+esc(row.revisionNote)+'</p>' : ''}
      <a class="ray-preview-url" href="${esc(row.url)}" target="_blank" rel="noopener noreferrer">${esc(row.url)}</a>
      <p class="ray-preview-conditions">${esc(row.accessNote)}</p></article>`).join('');
    $('ray-preview').innerHTML = '<p class="ray-preview-note">'+esc(batch.permissionNote)+'</p>'+html;
    pending = {workspace:getWorkspace(), batch};
    $('ray-stage').disabled = false;
  }
  function open(batch) {
    clearPreview();
    $('ray-form').reset();
    $('ray-file-label').hidden = !!batch;
    $('ray-case').innerHTML = getWorkspace().assessments.map(item =>
      `<option value="${esc(item.id)}">${esc(item.title)}</option>`).join('');
    $('ray-case').value = getSelected();
    if (batch) preview(batch);
    dialog.showModal();
    dialog.scrollTop = 0;
  }
  $('ray-file').onchange = async event => {
    clearPreview();
    const input = event.target;
    const file = input.files[0];
    if (!file) return;
    try {
      if (file.size > MAX_BYTES) throw Error('File exceeds 2 MB.');
      const raw = await file.text();
      if (dialog.open && input.files[0] === file) preview(parseRayBatch(raw));
    } catch (error) {
      if (input.files[0] === file) $('ray-error').textContent = error.message;
    }
  };
  $('ray-case').onchange = () => { $('ray-ack').checked = false; };
  $('ray-form').onsubmit = event => {
    event.preventDefault();
    try {
      if (!pending || pending.workspace !== getWorkspace()) throw Error('Reopen the preview in the current workspace.');
      const id = $('ray-case').value;
      const result = stageRay(getWorkspace(), pending.batch, id, {...settings(), accessAcknowledged:$('ray-ack').checked});
      dialog.close();
      pending = null;
      commit(result, id);
    } catch (error) {
      $('ray-error').textContent = error.message;
    }
  };

  function render() {
    $('content').innerHTML = `<section class="panel ray-command ray-console" aria-label="India command console">
      <div class="ray-ribbon">
        <div class="ray-ribbon-title">
          <span class="ray-ribbon-kicker">INDIA DESK</span>
          <h2>Ray × RUTHLESS</h2>
        </div>
        <p role="status" id="ray-status" class="ray-status-bar ray-status-loading">Contacting local Ray…</p>
        <div class="ray-ribbon-metrics">
          <div class="ray-metric-cell"><span class="ray-cell-label">CAPTURE IST</span><strong id="ray-capture-ist">—</strong></div>
          <div class="ray-metric-cell"><span class="ray-cell-label">NEWS INDEX</span><strong id="ray-news-stat">—</strong></div>
          <div class="ray-metric-cell"><span class="ray-cell-label">SELECTED</span><strong id="ray-selected-stat">0/6</strong></div>
        </div>
        <div class="actions ray-ribbon-actions">
          <button id="ray-import">Import from Ray</button>
          <button id="ray-refresh">Refresh feeds</button>
        </div>
      </div>

      <div class="ray-console-grid">
        <aside class="ray-col-sources" aria-label="India publisher health">
          <div class="ray-pane-head"><span>INDIA SOURCES</span><span id="ray-source-tally">—</span></div>
          <div id="ray-health" class="ray-grid" hidden></div>
          <div class="ray-source-context">
            <div class="ray-pane-head"><span>GEOGRAPHIC CONTEXT</span></div>
            <p class="muted">RUTHLESS does not render a map canvas. Use <strong>Review in Ray ↗</strong> on any report or lead to inspect context on the Ray globe.</p>
          </div>
        </aside>

        <div class="ray-col-centre">
          <div class="ray-leads">
            <details id="ray-early" open hidden><summary></summary><div></div></details>
            <details id="ray-rising" hidden><summary></summary><div></div></details>
            <details id="ray-briefing" hidden><summary>Headline comparison</summary><div></div></details>
          </div>
          <section class="ray-reports-pane" aria-label="Publisher reports">
            <div class="ray-pane-head"><span>PUBLISHER REPORTS · LAST 14 DAYS</span><span id="ray-count-mini">—</span></div>
            <div class="actions ray-toolbar">
              <input type="search" id="ray-search" aria-label="Search Ray reports" placeholder="Search headlines or publishers">
              <select id="ray-kind" aria-label="Publisher type"><option value="">All source types</option><option value="official">Official releases</option><option value="press">Newsroom reporting</option></select>
              <select id="ray-filter" aria-label="Ray publisher"><option value="">All publishers</option></select>
              <button id="ray-review" class="primary" disabled>Review selection</button>
            </div>
            <p class="muted ray-selection-bar" id="ray-count">Capture time shows when Ray read the feed. Verify event time and independence separately.</p>
            <div id="ray-list" class="ray-report-rows"></div>
          </section>

          <details id="ray-news" class="ray-activity-pane"${matchMedia('(min-height: 820px)').matches ? ' open' : ''} hidden>
            <summary></summary>
            <div class="ray-activity-body"></div>
          </details>
        </div>

        <aside class="ray-col-inspector" aria-label="Source provenance inspector">
          <div class="ray-pane-head"><span>INSPECTOR</span><span id="ray-insp-role">—</span></div>
          <div class="ray-insp-tabs" role="tablist" aria-label="Inspector view">
            <button type="button" role="tab" data-ray-tab="details" aria-selected="true">Details</button>
            <button type="button" role="tab" data-ray-tab="provenance" aria-selected="false">Provenance</button>
            <button type="button" role="tab" data-ray-tab="review" aria-selected="false">Review</button>
          </div>
          <div id="ray-inspector-body" class="ray-insp-body">
            <p class="muted">Select a report row to inspect its publisher, role, health, timestamps, and verification state separately.</p>
          </div>
          <div class="ray-insp-foot">LOCAL FIRST · SOURCE ATTRIBUTION RETAINED</div>
        </aside>
      </div>
    </section>`;

    const status = $('ray-status');
    const refresh = $('ray-refresh');
    const filter = $('ray-filter');
    const search = $('ray-search');
    const review = $('ray-review');
    const kind = $('ray-kind');
    const inspBody = $('ray-inspector-body');
    const inspRole = $('ray-insp-role');
    let links = new Map(), base = '', sourceList = [];
    const withinIndia = new Set(['rbi','sebi','the-hindu','indian-express']);
    const publisherOf = (row, map = links) => map.get(row.externalRecordId)?.publisherId ?? row.originGroup;
    const sourceType = row => links.get(row.externalRecordId)?.primary ? 'official' : 'press';
    function reviewHref(id) {
      if(typeof id!=='string'||! /^(?:gdelt:\d+|[a-f0-9]{24})$/.test(id))return '';
      return base+'#review='+id;
    }
    function reviewLink(id) {
      const href=reviewHref(id);
      return href?' · <a href="'+href+'" target="_blank" rel="noopener noreferrer">Review in Ray ↗</a>':'';
    }
    function clock(value, year) {
      if(!value || !Number.isFinite(Date.parse(value)))return 'No capture';
      return new Date(value).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',year,day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',hour12:false})+' IST';
    }
    // Say why entries the publisher sent are missing from this list.
    function excluded(source) {
      const labels = {outsideWindow:'older than 14 days', unreadable:'unreadable', notCovered:'outside coverage', duplicate:'duplicate', overLimit:'over the limit'};
      const counts = Object.entries(labels).filter(([key]) => Number(source.excluded?.[key]) > 0)
        .map(([key, label]) => Number(source.excluded[key])+' '+label);
      if (source.held) counts.push(Number(source.held)+' kept from earlier captures');
      return counts.length ? '<span>'+counts.join(' · ')+'</span>' : '';
    }
    function reviewRecords(rows, label, permissionNote) {
      try {
        open(parseRayBatch(JSON.stringify({
          format:'ruthless-source-batch', version:2, sourceSystem:RAY_SYSTEM,
          label, permissionNote, records:rows,
        })));
      } catch (error) { status.textContent = error.message; }
    }
    // Ray compares each state's unverified news links with its own past month.
    function drawRising(rising) {
      const panel = $('ray-rising');
      panel.hidden = !rising || !Array.isArray(rising.warnings);
      if (panel.hidden) return;
      const ready = rising.status === 'READY';
      panel.querySelector('summary').textContent = `Rising reports by state · ${ready ? rising.warnings.length+' on '+rising.day : 'not ready'}`;
      const link = value => { try { return sourceURL(value); } catch { return ''; } };
      panel.querySelector('div').innerHTML = !ready ? `<p>${rising.status === 'STALE' ? 'The newest complete day is too old for a warning.' : rising.status === 'LOADING' ?
          `Ray is loading GDELT history: ${Number(rising.daysHeld)} of ${Number(rising.daysNeeded)} days ready.` : 'Open News review in Ray and choose Load past month.'}</p>` :
        `<p>These states had more unverified news links than usual. This does not confirm an event or predict an attack.</p>
        ${rising.warnings.slice(0, 8).map(item => `<article class="ray-passage"><strong>${esc(item.state)} · ${item.topic === 'protest' ? 'Protests' : 'Violence'}</strong>
          <p>${Number(item.count)} links, usually ${Math.round(Number(item.usual))}${(Array.isArray(item.links) ? item.links : []).slice(0, 3).map(link).filter(Boolean)
            .map((url, i) => ` · <a href="${esc(url)}" target="_blank" rel="noopener noreferrer">Source ${i + 1} ↗</a>`).join('')}</p></article>`).join('') || '<p>No state was above its usual level on this day.</p>'}
        <p class="muted">${esc(rising.evaluation)}</p>`;
    }
    function drawBriefing(briefing) {
      const panel = $('ray-briefing');
      panel.hidden = true;
      if (briefing?.format !== 'ruthless-ray-briefing-v1' || briefing.scope !== 'india') return;
      const byId = new Map(records.map(row => [row.externalRecordId, row]));
      const citations = new Map(briefing.citations.map(citation => [citation.recordId, citation]));
      const pairs = briefing.repeatedCoverageLeads.flatMap(lead => {
        const left = byId.get(lead.leftRecordId), right = byId.get(lead.rightRecordId);
        const first = citations.get(lead.leftRecordId), second = citations.get(lead.rightRecordId);
        return left && right && first && second ? [{rows:[left, right], citations:[first, second], lead}] : [];
      });
      panel.querySelector('summary').textContent = `Headline comparison · ${briefing.totalPairs} leads · ${briefing.compared} reports compared`;
      const content = panel.querySelector('div');
      content.innerHTML = `<p>${esc(briefing.interpretation)}</p><p class="muted">Matches require at least ${esc(briefing.method.minimumSharedTerms)} shared terms, ${Math.round(100 * briefing.method.minimumSimilarity)}% wording overlap and publisher dates within ${esc(briefing.method.maximumDateGapDays)} days.</p>
        ${pairs.length ? `<p>Showing ${pairs.length} of ${esc(briefing.totalPairs)} headline matches.</p>` : '<p>No cross-publisher headline matches met the threshold in this capture.</p>'}
        ${pairs.map(({rows, citations, lead}, index) => `<article class="ray-passage">
          <strong>${Math.round(100 * lead.similarity)}% wording overlap</strong>
          <p>${lead.sharedOrigin ? 'Both credit '+esc(lead.sharedOrigin)+': this is one source, not two.' : 'Check each original for agency credits before counting these as two sources.'}</p>
          <ul>${rows.map((row, index) => {
            const citation = citations[index];
            const time = citation.sourceTime.kind === 'date' ? `Publisher date ${citation.sourceTime.value}` :
              `${citation.sourceTime.kind === 'updated' ? 'Updated' : 'Published'} ${clock(citation.sourceTime.value, 'numeric')}`;
            return `<li><a href="${esc(row.url)}" target="_blank" rel="noopener noreferrer">${esc(row.excerpt)}</a>${reviewLink(citation.rayReportId)}<br>
              <span class="muted">${sourceType(row) === 'official' ? 'Official release' : 'Newsroom'} · ${esc(row.publisher)} · ${esc(time)} · Feed ${esc(citation.feedStatus)}</span></li>`;
          }).join('')}</ul>
          <button type="button" data-ray-pair="${index}">Review these two reports</button></article>`).join('')}`;
      content.querySelectorAll('[data-ray-pair]').forEach(button => {
        button.onclick = () => reviewRecords(pairs[Number(button.dataset.rayPair)].rows, 'Ray · Headline comparison',
          'Headline overlap is a review lead. Check publisher terms, source independence and event details before citing.');
      });
      panel.hidden = false;
    }
    function clockShort(value) {
      if(!value || !Number.isFinite(Date.parse(value)))return '—';
      return new Date(value).toLocaleString('en-IN',{timeZone:'Asia/Kolkata',hour:'2-digit',minute:'2-digit',hour12:false})+' IST';
    }
    const selected = new Set();
    let records = [];
    let eventLeads = new Map();
    let showAllEarly = false;
    const sourceTime = row => links.get(row.externalRecordId)?.sourceTime ?? row.reportedAt;
    // Use the analyst's matches once a report is in an assessment.
    function verification(row) {
      const workspace = getWorkspace(), index = verificationIndex(workspace);
      const ray = new Set(workspace.importBatches.filter(item => item.sourceSystem === RAY_SYSTEM).map(item => item.id));
      const held = workspace.documents.filter(doc => ray.has(doc.importBatchId) && doc.externalRecordId === row.externalRecordId)
        .map(doc => index.get('source_excerpt:'+doc.id)).filter(Boolean);
      return held.find(status => status.code !== 'single') ?? feedVerification(row);
    }
    function findEventLeads() {
      eventLeads = new Map();
      const rows = records.map(row => ({id:row.externalRecordId, text:row.excerpt, date:row.reportedAt, publisher:publisherOf(row), row}));
      for (const {left, right} of possibleSameEvents(rows)) {
        for (const [one, other] of [[left, right], [right, left]]) eventLeads.set(one.id, [...eventLeads.get(one.id) ?? [], other.row]);
      }
    }
    function eventLeadList(row) {
      const others = eventLeads.get(row.externalRecordId) ?? [];
      if (!others.length) return '<p class="muted">No other publisher in this capture has a similar event headline.</p>';
      return `<h4>Possibly the same event</h4><ul class="ray-event-leads">${others.map(other => `<li><a href="${esc(other.url)}" target="_blank" rel="noopener noreferrer">${esc(other.excerpt)}</a><br><span class="muted">${esc(other.publisher)} · ${esc(other.reportedAt)}</span></li>`).join('')}</ul>
        <p class="muted">Matched on event words, places and numbers. Read both originals and check the place, time and agency credit.</p>
        <button type="button" data-ray-compare>Review these ${others.length + 1 > 6 ? 'six' : others.length + 1} reports</button>`;
    }
    // Pick recent headlines that state a security or safety event, with the words that matched.
    function drawEarly() {
      const panel = $('ray-early');
      const recent = records.filter(row => Date.now() - Date.parse(sourceTime(row)) < 48 * 3600000);
      const alerts = recent.map(row => ({row, signals:headlineSignals(row.excerpt).signals.filter(s => s.polarity === 'Reported claim')}))
        .filter(alert => alert.signals.length).sort((a, b) => sourceTime(b.row).localeCompare(sourceTime(a.row)));
      panel.hidden = false;
      panel.querySelector('summary').textContent = `Read first · ${alerts.length} of ${recent.length} headlines from the past 48 hours`;
      panel.querySelector('div').innerHTML = `<p>These headlines contain event wording. Open the original before relying on one. A headline missing here is not a sign of safety.</p>
        ${(showAllEarly ? alerts : alerts.slice(0, 8)).map(({row, signals}) => `<article class="ray-passage"><strong>${esc(row.excerpt)}</strong>
          <p>${signals.map(s => esc(s.label)+': “'+esc(s.quote)+'”').join(' · ')}</p>
          <p class="muted">${esc(row.publisher)} · ${esc(/T/.test(sourceTime(row)) ? clock(sourceTime(row)) : sourceTime(row))} · Origin: ${esc(row.originBasis)} ·
          <a href="${esc(row.url)}" target="_blank" rel="noopener noreferrer">Read original ↗</a>${reviewLink(links.get(row.externalRecordId)?.id)}</p>
          <button type="button" data-ray-early="${esc(row.externalRecordId)}"${!selected.has(row) && selected.size >= 6 ? ' disabled' : ''}>${selected.has(row) ? 'Remove from selection' : 'Add to selection'}</button></article>`).join('') || '<p>No recent headline matched.</p>'}
        ${!showAllEarly && alerts.length > 8 ? `<button type="button" id="ray-early-all">Show all ${alerts.length}</button>` : ''}
        <p class="muted">${esc(HEADLINE_EVALUATION)}</p>`;
    }
    $('ray-early').onclick = event => {
      const button = event.target.closest('button');
      if (!button) return;
      const id = button.dataset.rayEarly;
      const row = records.find(item => item.externalRecordId === id);
      if (!row) showAllEarly = true;
      else {
        focusedId = id;
        if (!selected.delete(row)) selected.add(row);
      }
      draw();
      $('ray-early').querySelector(row ? '[data-ray-early="'+id+'"]' : '[data-ray-early]')?.focus({preventScroll:true});
    };
    let focusedId = '';
    let activeTab = 'details';

    function drawInspector() {
      const row = records.find(item => item.externalRecordId === focusedId) || null;
      const src = row ? sourceList.find(s => s.id === publisherOf(row)) : null;
      const role = row ? sourceType(row) : '';
      const isOfficial = role === 'official';
      const health = src ? src.status : 'UNKNOWN';
      const rHref = row ? reviewHref(links.get(row.externalRecordId)?.id) : '';
      inspRole.textContent = row ? (isOfficial ? 'OFFICIAL' : 'NEWSROOM') : '—';

      document.querySelectorAll('[data-ray-tab]').forEach(btn => {
        btn.setAttribute('aria-selected', String(btn.dataset.rayTab === activeTab));
      });

      if (activeTab === 'review') {
        const picked = [...selected];
        inspBody.innerHTML = `<div class="ray-insp-section">
          <div class="ray-insp-badges"><span class="ray-kind-badge">${picked.length}/6 SELECTED</span><span class="ray-kind-badge is-pending">ACK REQUIRED</span></div>
          <p class="muted">Staging into Document intake requires previewing excerpts, selecting a destination assessment, and confirming reuse conditions.</p>
          ${picked.length ? `<ul class="ray-picked-list">${picked.map(item => `<li><div><strong>${esc(item.publisher)}</strong><span>${esc(item.title)}</span></div><button type="button" data-ray-uncheck="${esc(item.externalRecordId)}" aria-label="Remove ${esc(item.title)} from selection">×</button></li>`).join('')}</ul>` : '<p class="ray-insp-empty">Check up to six publisher reports in the center list to stage them for review.</p>'}
          <div class="ray-insp-actions">
            <button type="button" class="primary" id="ray-insp-review" ${picked.length?'':'disabled'}>Review selection (${picked.length})</button>
            <button type="button" id="ray-insp-import">Import exported JSON file</button>
          </div>
          ${row ? `<a class="ray-insp-link" href="${esc(row.url)}" target="_blank" rel="noopener noreferrer">Open original article ↗</a>` : ''}
          ${rHref ? `<a class="ray-insp-link" href="${rHref}" target="_blank" rel="noopener noreferrer">Review in Ray ↗</a>` : ''}
        </div>`;
        const bRev = $('ray-insp-review');
        if (bRev) bRev.onclick = () => review.click();
        const bImp = $('ray-insp-import');
        if (bImp) bImp.onclick = () => $('ray-import')?.click();
        inspBody.querySelectorAll('[data-ray-uncheck]').forEach(btn => {
          btn.onclick = () => {
            const target = records.find(item => item.externalRecordId === btn.dataset.rayUncheck);
            if (target) { selected.delete(target); draw(); }
          };
        });
        return;
      }

      if (!row) {
        inspBody.innerHTML = `<p class="ray-insp-empty">${records.length ? 'Select a report row to inspect its provenance and timestamps.' : 'Waiting for local Ray feeds or JSON import.'}</p>`;
        return;
      }

      if (activeTab === 'provenance') {
        const healthClass = health === 'OK' ? 'is-ok' : health === 'STALE' ? 'is-amber' : 'is-err';
        inspBody.innerHTML = `<div class="ray-insp-section">
          <table class="ray-matrix"><tbody>
            <tr><th>Publisher</th><td>${esc(row.publisher)}</td></tr>
            <tr><th>Source role</th><td><span class="ray-kind-badge${isOfficial?' is-official':''}">${isOfficial?'Official release':'Newsroom reporting'}</span></td></tr>
            <tr><th>Source health</th><td><span class="ray-health-pill ${healthClass}">${esc(health)}</span></td></tr>
            <tr><th>Verification</th><td><span class="ray-kind-badge verify-${verification(row).tone}">${esc(verification(row).label)}</span> ${esc(verification(row).meaning)}</td></tr>
            <tr><th>Pub. date</th><td>${esc(row.reportedAt)}</td></tr>
            <tr><th>Event time</th><td>Unavailable — verify in original</td></tr>
            <tr><th>Captured</th><td>${clock(src?.retrievedAt)}</td></tr>
            <tr><th>Origin</th><td>${esc(row.originBasis)}${row.originBasis === 'Not established' ? '' : ' ('+esc(row.originGroup)+')'}. ${esc(row.originNote)}</td></tr>
            ${row.revisionNote ? '<tr><th>Correction</th><td>'+esc(row.revisionNote)+'</td></tr>' : ''}
            <tr><th>Record ID</th><td class="ray-mono-break">${esc(row.externalRecordId)}</td></tr>
            <tr><th>Original URL</th><td><a href="${esc(row.url)}" target="_blank" rel="noopener noreferrer">${esc(row.url)}</a></td></tr>
          </tbody></table>
          <p class="ray-insp-conditions">${esc(row.accessNote)}</p>
        </div>`;
        return;
      }

      inspBody.innerHTML = `<div class="ray-insp-section">
        <div class="ray-insp-badges">
          <span class="ray-kind-badge${isOfficial?' is-official':''}">${isOfficial?'Official release':'Newsroom'}</span>
          <span class="ray-kind-badge ${health==='OK'?'is-ok':health==='STALE'?'is-amber':'is-err'}">Feed ${esc(health)}</span>
          <span class="ray-kind-badge verify-${verification(row).tone}">${esc(verification(row).label)}</span>
        </div>
        <h3 class="ray-insp-title">${esc(row.title)}</h3>
        ${row.title === row.excerpt ? '' : `<blockquote class="source-excerpt ray-insp-excerpt">${esc(row.excerpt)}</blockquote>`}
        <table class="ray-matrix"><tbody>
          <tr><th>Publisher</th><td>${esc(row.publisher)}</td></tr>
          <tr><th>Reported</th><td>${esc(row.reportedAt)}</td></tr>
          <tr><th>Captured</th><td>${clock(src?.retrievedAt)}</td></tr>
          <tr><th>Locator</th><td>${esc(row.locator)}</td></tr>
        </tbody></table>
        <p class="muted">${esc(verification(row).meaning)}</p>
        ${eventLeadList(row)}
        <div class="ray-insp-actions">
          <a class="ray-insp-link" href="${esc(row.url)}" target="_blank" rel="noopener noreferrer">Read original ↗</a>
          ${rHref ? `<a class="ray-insp-link" href="${rHref}" target="_blank" rel="noopener noreferrer">Review in Ray ↗</a>` : ''}
        </div>
      </div>`;
      const compare = inspBody.querySelector('[data-ray-compare]');
      if (compare) compare.onclick = () => reviewRecords([row, ...eventLeads.get(row.externalRecordId)].slice(0, 6), 'Ray · Possible same event',
        'Matched on event words, places and numbers. Check place, time and source independence before citing.');
    }

    document.querySelectorAll('[data-ray-tab]').forEach(btn => {
      btn.onclick = () => { activeTab = btn.dataset.rayTab; drawInspector(); };
    });

    function draw() {
      const query = search.value.trim().toLowerCase();
      const matches = records.filter(row => (!filter.value || row.publisher === filter.value) &&
        (!kind.value || sourceType(row)===kind.value) &&
        (row.publisher+' '+row.excerpt).toLowerCase().includes(query));
      if (!focusedId && matches.length) focusedId = matches[0].externalRecordId;
      $('ray-count').textContent = matches.length+' matching · '+selected.size+' of 6 selected across filters';
      $('ray-count-mini').textContent = matches.length+' rows';
      $('ray-selected-stat').textContent = selected.size+'/6';
      review.disabled = !selected.size;
      drawEarly();
      $('ray-list').innerHTML = matches.map(row => {
        const official = sourceType(row) === 'official';
        const isFocused = row.externalRecordId === focusedId;
        const isChecked = selected.has(row);
        const others = eventLeads.get(row.externalRecordId)?.length ?? 0;
        return `<article class="ray-passage${isFocused?' is-focused':''}${isChecked?' is-checked':''}" data-ray-row="${esc(row.externalRecordId)}">
          <div class="ray-row-grid">
            <label class="checkline"><input type="checkbox" value="${row.externalRecordId}"
              ${isChecked ? 'checked' : selected.size >= 6 ? 'disabled' : ''}>
              <span>${esc(row.excerpt)}</span></label>
            <p class="muted ray-meta"><span class="ray-kind-badge${official?' is-official':''}">${official?'Official release':'Newsroom'}</span> · ${esc(row.publisher)} · ${esc(row.reportedAt)} ·
              <a href="${esc(row.url)}" target="_blank" rel="noopener noreferrer">Read original ↗</a>${reviewLink(links.get(row.externalRecordId)?.id)}${others ? ' · '+others+(others === 1 ? ' possible match' : ' possible matches') : ''}</p>
          </div>
          <button type="button" class="ray-inspect-btn" data-ray-focus="${esc(row.externalRecordId)}" aria-pressed="${isFocused}" aria-label="Inspect ${esc(row.publisher)} report">Details</button>
        </article>`;
      }).join('') || '<p class="ray-empty">No reports match the current filters.</p>';
      drawInspector();
    }

    $('ray-list').onchange = event => {
      const row = records.find(item => item.externalRecordId === event.target.value);
      if (!row) return;
      focusedId = row.externalRecordId;
      if (event.target.checked) selected.add(row);
      else selected.delete(row);
      draw();
      $('ray-list').querySelector('input[value="'+row.externalRecordId+'"]')?.focus({preventScroll:true});
    };
    $('ray-list').onclick = event => {
      const focusBtn = event.target.closest('[data-ray-focus]');
      if (focusBtn) {
        focusedId = focusBtn.dataset.rayFocus;
        draw();
        $('ray-list').querySelector('[data-ray-focus="'+focusedId+'"]')?.focus({preventScroll:true});
        return;
      }
      if (event.target.closest('a, input, label.checkline')) return;
      const article = event.target.closest('[data-ray-row]');
      if (article) {
        focusedId = article.dataset.rayRow;
        draw();
      }
    };
    search.oninput = filter.onchange = kind.onchange = draw;
    review.onclick = () => reviewRecords([...selected], 'Ray · Global Updates',
      'Public feed headlines. Check source terms and independence before reuse.');
    async function load() {
      if (selected.size && !confirm('Clear the current selection and refresh Ray?')) return;
      refresh.disabled = true;
      status.classList.remove('ray-status-offline');
      status.classList.add('ray-status-loading');
      status.textContent = 'Contacting local Ray…';
      try {
        const response = await fetch('/api/ray/feed', {headers:{'X-Ray-Feed':'1'}, signal:AbortSignal.timeout(24000)});
        if (!response.ok) throw Error();
        const feed = await response.json();
        if (!status.isConnected) return;
        const rows = feed.records.map(checkRecord);
        if (!Number.isInteger(feed.port) || feed.port < 1024 || feed.port > 65535) throw Error();
        const byId = new Map(feed.links.map(link=>[link.key,link]));
        if(!rows.every(row=>withinIndia.has(publisherOf(row, byId))&&typeof byId.get(row.externalRecordId)?.primary==='boolean'))throw Error();
        sourceList = feed.sources.filter(s=>withinIndia.has(s.id));
        const latestRetr = sourceList.map(s=>s.retrievedAt).filter(Boolean).sort().at(-1);
        $('ray-capture-ist').textContent = clockShort(latestRetr);
        const health = sourceList.map(s => {
          const items=rows.filter(row=>publisherOf(row, byId)===s.id);
          const isOfficial=['rbi','sebi'].includes(s.id);
          const healthClass=s.status==='OK'?(s.retrievedAt?'ray-card-ok':'ray-card-stale'):s.status==='STALE'?'ray-card-stale':'ray-card-error';
          return `<div class="${isOfficial?'ray-card-official':'ray-card-newsroom'} ${healthClass}"><small>${isOfficial?'OFFICIAL':'NEWSROOM'} · ${esc(s.status)}</small>
          <strong>${esc(s.name)}</strong><span>${items.length} reports${items.length ? ' · '+esc(items.at(-1).reportedAt)+' to '+esc(items[0].reportedAt) : ''}</span>
          <span>Captured ${clock(s.retrievedAt)}</span>${s.error?'<span class="error">'+esc(s.error)+'</span>':''}${excluded(s)}</div>`;
        }).join('');
        links=byId;
        base='http://127.0.0.1:'+feed.port+'/';
        const news=feed.news;
        const leads=new Map();
        for(const item of news.reports){
          if(item.countryCode!=='IN'||leads.has(item.sourceUrl))continue;
          try{if(!sourceURL(item.sourceUrl))continue;}catch{continue;}
          leads.set(item.sourceUrl,item);
        }
        $('ray-news-stat').textContent = news.status+' · '+leads.size;
        $('ray-news').hidden=false;
        $('ray-news').querySelector('summary').textContent='India news leads · '+leads.size+' unique links · GDELT '+news.status+' · Latest index '+clock(news.latestBatch);
        $('ray-news').querySelector('div').innerHTML=(news.error?'<p class="ray-news-note">'+esc(news.error)+'</p>':'')+'<p class="ray-news-note">Automated location tags can be wrong. Review the original before citing. Index times are separate from event times.</p><div class="ray-news-grid">'+
          [...leads.values()].map(item=>`<article class="ray-passage ray-news-item"><span class="ray-news-meta"><strong>${esc(item.publisher)}</strong> · ${esc(item.place)} · Indexed ${clock(item.indexedAt)}</span><span class="ray-news-links"><a target="_blank" rel="noopener noreferrer" href="${esc(item.sourceUrl)}">Read original ↗</a>${reviewLink(item.id)}</span></article>`).join('')+'</div>';
        const available = sourceList.filter(s => s.status === 'OK').length;
        $('ray-source-tally').textContent = available+'/'+sourceList.length+' OK';
        $('ray-health').hidden = false;
        $('ray-health').innerHTML = health;
        status.classList.remove('ray-status-loading', 'ray-status-offline');
        status.innerHTML = `${rows.length} reports · ${available}/${feed.sources.length} feeds available · ${Number(feed.omitted)} omitted ·
          <a href="/india-source-health" target="_blank" rel="noopener noreferrer">Source health ↗</a> ·
          <a href="http://127.0.0.1:${feed.port}/" target="_blank" rel="noopener noreferrer">Open Ray globe ↗</a>`;
        selected.clear();
        records = rows;
        findEventLeads();
        focusedId = rows[0]?.externalRecordId || '';
        const previousPublisher=filter.value;
        filter.innerHTML = '<option value="">All publishers</option>' +
          [...new Set(rows.map(row => row.publisher))].sort().map(name => '<option>'+esc(name)+'</option>').join('');
        if(rows.some(row=>row.publisher===previousPublisher))filter.value=previousPublisher;
        draw();
        drawRising(feed.earlyWarning);
        drawBriefing(feed.briefing);
      } catch {
        status.classList.remove('ray-status-loading');
        status.classList.add('ray-status-offline');
        $('ray-news-stat').textContent = 'OFFLINE';
        $('ray-source-tally').textContent = 'OFFLINE';
        status.textContent = 'Ray unavailable. Start both local servers or import a file.' +
          (records.length ? ' Displaying the last loaded reports.' : '');
        drawInspector();
      } finally { refresh.disabled = false; }
    }
    refresh.onclick = load;
    void load();
  }
  return {open, render};
}
