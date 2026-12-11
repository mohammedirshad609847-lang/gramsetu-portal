const COMPLAINT_STEPS = ['Submitted', 'Assigned', 'In Progress', 'Resolved'];
const CIVIC_STEPS = ['Reported', 'Inspected', 'Work Order Issued', 'Fixed'];
const APP_STEPS = ['Submitted', 'Gram Sabha Verified', 'Block Approved', 'Disbursed'];

const state = {
  officer: null,
  activeTab: 'overview',
  data: null,
  modalSubmit: null
};

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDate(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function statusBadge(status) {
  const s = String(status || '').toLowerCase();
  if (['resolved', 'completed', 'fixed', 'disbursed'].includes(s)) return 'badge-green';
  if (['in progress', 'in transit', 'inspected', 'work order issued', 'gram sabha verified', 'block approved'].includes(s)) return 'badge-blue';
  if (['delayed', 'missed', 'high', 'open'].includes(s)) return 'badge-red';
  if (['assigned', 'submitted', 'reported', 'medium'].includes(s)) return 'badge-amber';
  return 'badge-gray';
}

function renderPipeline(steps, currentStatus) {
  const idx = steps.indexOf(currentStatus);
  return `<div class="pipeline">${steps
    .map((step, i) => {
      const cls = i < idx ? 'done' : i === idx ? 'current' : '';
      return `<div class="pipe-step ${cls}">${escapeHtml(step)}</div>`;
    })
    .join('')}</div>`;
}

function showToast(message, isError = false) {
  const container = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = `toast${isError ? ' error' : ''}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(payload.error || 'Request failed');
  }
  return payload;
}

function switchTab(tabId) {
  state.activeTab = tabId;
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabId);
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabId}`);
  });
}

function renderAll() {
  if (!state.data) return;
  renderOverview();
  renderComplaints();
  renderWaste();
  renderCivic();
  renderSchemes();
}

function renderOverview() {
  const { stats, complaints, civicIssues, wasteRoutes } = state.data;
  const compRate = stats.complaints.total ? Math.round((stats.complaints.resolved / stats.complaints.total) * 100) : 0;

  document.getElementById('overviewStats').innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">GP Complaints</div>
      <div class="kpi-value">${stats.complaints.total}</div>
      <div class="kpi-sub">${stats.complaints.resolved} resolved (${compRate}%)</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Waste Coverage Today</div>
      <div class="kpi-value">${stats.waste.coveragePercent}%</div>
      <div class="kpi-sub">${stats.waste.completedRoutes}/${stats.waste.totalRoutes} wards completed</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Civic Issues Open</div>
      <div class="kpi-value">${stats.civic.open}</div>
      <div class="kpi-sub">${stats.civic.fixed} of ${stats.civic.total} fixed</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">SHG Applications</div>
      <div class="kpi-value">${stats.schemes.totalApplications}</div>
      <div class="kpi-sub">${stats.schemes.totalSchemes} published schemes</div>
    </div>
  `;

  const recentCombined = [
    ...complaints.slice(0, 2).map((c) => ({
      id: c.id,
      title: c.subject,
      meta: `${c.ward} • ${c.category} • Citizen: ${c.citizenName}`,
      status: c.status
    })),
    ...civicIssues.slice(0, 2).map((i) => ({
      id: i.id,
      title: `${i.issueType}: ${i.location}`,
      meta: `${i.ward} • Severity: ${i.severity}`,
      status: i.status
    }))
  ];

  document.getElementById('overviewRecentIssues').innerHTML = recentCombined.length
    ? recentCombined
        .map(
          (item) => `
      <div class="record-item">
        <div class="record-top">
          <span class="record-id">${escapeHtml(item.id)}</span>
          <span class="badge ${statusBadge(item.status)}">${escapeHtml(item.status)}</span>
        </div>
        <div class="record-title">${escapeHtml(item.title)}</div>
        <div class="record-meta">${escapeHtml(item.meta)}</div>
      </div>`
        )
        .join('')
    : '<p class="record-desc">No citizen complaints or civic issues submitted yet.</p>';

  document.getElementById('overviewWasteSummary').innerHTML = wasteRoutes
    .map((r) => {
      const pct = r.totalHouseholds ? Math.round((r.householdsCovered / r.totalHouseholds) * 100) : 0;
      return `
        <div class="record-item">
          <div class="record-top">
            <strong>${escapeHtml(r.ward)}</strong>
            <span class="badge ${statusBadge(r.status)}">${escapeHtml(r.status)}</span>
          </div>
          <div class="record-meta">
            <span>Vehicle: ${escapeHtml(r.vehicleId)}</span>
            <span>Wet: ${r.wetWasteKg} kg • Dry: ${r.dryWasteKg} kg</span>
          </div>
          <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
        </div>`;
    })
    .join('');
}

function renderComplaints() {
  const search = document.getElementById('compSearch').value.trim().toLowerCase();
  const statusFilter = document.getElementById('compStatusFilter').value;

  const list = state.data.complaints.filter((c) => {
    const matchStatus = !statusFilter || c.status === statusFilter;
    const matchSearch =
      !search ||
      c.id.toLowerCase().includes(search) ||
      c.subject.toLowerCase().includes(search) ||
      c.ward.toLowerCase().includes(search) ||
      c.category.toLowerCase().includes(search);
    return matchStatus && matchSearch;
  });

  const el = document.getElementById('complaintsList');
  if (!list.length) {
    el.innerHTML = '<p class="record-desc">No complaints match your filter.</p>';
    return;
  }

  el.innerHTML = list
    .map(
      (c) => `
      <div class="record-item">
        <div class="record-top">
          <div>
            <span class="record-id">${escapeHtml(c.id)}</span>
            <span class="badge ${statusBadge(c.priority)}">${escapeHtml(c.priority)}</span>
          </div>
          <span class="badge ${statusBadge(c.status)}">${escapeHtml(c.status)}</span>
        </div>
        <div class="record-title">${escapeHtml(c.subject)}</div>
        <div class="record-meta">
          <span>${escapeHtml(c.ward)}</span>
          <span>Category: ${escapeHtml(c.category)}</span>
          <span>Citizen: ${escapeHtml(c.citizenName)} (${escapeHtml(c.phone || 'N/A')})</span>
          <span>Filed: ${formatDate(c.createdAt)}</span>
        </div>
        <p class="record-desc">${escapeHtml(c.description)}</p>
        <div class="record-note">
          <strong>Officer:</strong> ${escapeHtml(c.assignedOfficer)}<br/>
          <strong>Remarks:</strong> ${escapeHtml(c.remarks)}
        </div>
        ${renderPipeline(COMPLAINT_STEPS, c.status)}
        <div style="margin-top:0.6rem">
          <button type="button" class="btn btn-sm btn-primary" data-edit-complaint="${escapeHtml(c.id)}">Assign / Update Status</button>
        </div>
      </div>`
    )
    .join('');
}

function renderWaste() {
  const { stats, wasteRoutes, missedPickups } = state.data;

  document.getElementById('wasteSummaryBar').innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">Household Coverage</div>
      <div class="kpi-value">${stats.waste.coveragePercent}%</div>
      <div class="kpi-sub">${stats.waste.completedRoutes} of ${stats.waste.totalRoutes} wards done</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Wet / Organic Waste</div>
      <div class="kpi-value">${stats.waste.totalWetKg} kg</div>
      <div class="kpi-sub">Compost pit intake</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Dry / Recyclable</div>
      <div class="kpi-value">${stats.waste.totalDryKg} kg</div>
      <div class="kpi-sub">MRF center intake</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Missed Pickup Alerts</div>
      <div class="kpi-value">${stats.waste.openMissedPickups}</div>
      <div class="kpi-sub">Open citizen reports</div>
    </div>
  `;

  document.getElementById('wasteRoutesGrid').innerHTML = wasteRoutes
    .map((r) => {
      const pct = r.totalHouseholds ? Math.round((r.householdsCovered / r.totalHouseholds) * 100) : 0;
      return `
        <div class="waste-card">
          <div class="record-top">
            <strong>${escapeHtml(r.ward)}</strong>
            <span class="badge ${statusBadge(r.status)}">${escapeHtml(r.status)}</span>
          </div>
          <div class="record-meta">
            <span>Vehicle: ${escapeHtml(r.vehicleId)}</span>
            <span>Worker: ${escapeHtml(r.workerName)}</span>
          </div>
          <div class="record-meta">
            <span>Scheduled: ${escapeHtml(r.scheduledTime)}</span>
            <span>Actual: ${escapeHtml(r.actualTime)}</span>
          </div>
          <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
          <div class="record-meta">
            <span>Households: ${r.householdsCovered}/${r.totalHouseholds} (${pct}%)</span>
            <span>Wet: ${r.wetWasteKg}kg • Dry: ${r.dryWasteKg}kg</span>
          </div>
          <button type="button" class="btn btn-sm btn-primary" data-edit-waste="${escapeHtml(r.id)}">Update Route Log</button>
        </div>`;
    })
    .join('');

  const mpList = document.getElementById('missedPickupsList');
  mpList.innerHTML = missedPickups.length
    ? missedPickups
        .map(
          (m) => `
          <div class="record-item">
            <div class="record-top">
              <span class="record-id">${escapeHtml(m.id)}</span>
              <span class="badge ${statusBadge(m.status)}">${escapeHtml(m.status)}</span>
            </div>
            <div class="record-title">${escapeHtml(m.ward)} — ${escapeHtml(m.landmark)}</div>
            <div class="record-meta"><span>Reported by ${escapeHtml(m.reporterName)}</span><span>${formatDate(m.createdAt)}</span></div>
            ${m.notes ? `<p class="record-desc">${escapeHtml(m.notes)}</p>` : ''}
            ${
              m.status === 'Open'
                ? `<button type="button" class="btn btn-sm btn-secondary" data-resolve-missed="${escapeHtml(m.id)}">Mark Resolved</button>`
                : ''
            }
          </div>`
        )
        .join('')
    : '<p class="record-desc">No missed pickup reports.</p>';
}

function renderCivic() {
  const typeFilter = document.getElementById('civTypeFilter').value;
  const statusFilter = document.getElementById('civStatusFilter').value;

  const list = state.data.civicIssues.filter((i) => {
    return (!typeFilter || i.issueType === typeFilter) && (!statusFilter || i.status === statusFilter);
  });

  const el = document.getElementById('civicList');
  if (!list.length) {
    el.innerHTML = '<p class="record-desc">No civic issues match your filter.</p>';
    return;
  }

  el.innerHTML = list
    .map(
      (i) => `
      <div class="record-item">
        <div class="record-top">
          <div>
            <span class="record-id">${escapeHtml(i.id)}</span>
            <span class="badge badge-gray">${escapeHtml(i.issueType)}</span>
            <span class="badge ${statusBadge(i.severity)}">${escapeHtml(i.severity)}</span>
          </div>
          <span class="badge ${statusBadge(i.status)}">${escapeHtml(i.status)}</span>
        </div>
        <div class="record-title">${escapeHtml(i.location)}</div>
        <div class="record-meta">
          <span>${escapeHtml(i.ward)}</span>
          <span>Citizen: ${escapeHtml(i.reporterName)} (${escapeHtml(i.phone || 'N/A')})</span>
          <span>${formatDate(i.createdAt)}</span>
        </div>
        <p class="record-desc">${escapeHtml(i.description)}</p>
        <div class="record-note">
          <strong>Assigned Crew:</strong> ${escapeHtml(i.assignedCrew)}<br/>
          <strong>Resolution Update:</strong> ${escapeHtml(i.resolutionNote)}
        </div>
        ${renderPipeline(CIVIC_STEPS, i.status)}
        <div style="margin-top:0.6rem">
          <button type="button" class="btn btn-sm btn-primary" data-edit-civic="${escapeHtml(i.id)}">Dispatch / Update Stage</button>
        </div>
      </div>`
    )
    .join('');
}

function renderSchemes() {
  const search = document.getElementById('schemeSearch').value.trim().toLowerCase();
  const catFilter = document.getElementById('schemeCategoryFilter').value;
  const { schemes, schemeApplications } = state.data;

  const filtered = schemes.filter((s) => {
    const matchCat = !catFilter || s.category === catFilter;
    const matchSearch =
      !search ||
      s.title.toLowerCase().includes(search) ||
      s.eligibility.toLowerCase().includes(search) ||
      s.benefit.toLowerCase().includes(search);
    return matchCat && matchSearch;
  });

  document.getElementById('schemesGrid').innerHTML = filtered.length
    ? filtered
        .map(
          (s) => `
      <div class="scheme-card">
        <div>
          <span class="badge badge-blue">${escapeHtml(s.category)}</span>
          <h4>${escapeHtml(s.title)}</h4>
          <div class="scheme-benefit">${escapeHtml(s.benefit)}</div>
          <p class="record-desc"><strong>Eligibility:</strong> ${escapeHtml(s.eligibility)}</p>
          <p class="record-meta"><strong>Docs:</strong> ${escapeHtml(s.documents)}</p>
          <p class="record-meta"><strong>Deadline:</strong> ${escapeHtml(s.deadline)}</p>
        </div>
      </div>`
        )
        .join('')
    : '<p class="record-desc">No schemes published yet. Use the form to publish a scheme.</p>';

  document.getElementById('applicationsList').innerHTML = schemeApplications.length
    ? schemeApplications
        .map(
          (a) => `
          <div class="record-item">
            <div class="record-top">
              <span class="record-id">${escapeHtml(a.id)}</span>
              <span class="badge ${statusBadge(a.status)}">${escapeHtml(a.status)}</span>
            </div>
            <div class="record-title">${escapeHtml(a.schemeTitle)}</div>
            <div class="record-meta">
              <span>Applicant: ${escapeHtml(a.applicantName)}</span>
              <span>SHG: ${escapeHtml(a.shgName)}</span>
              <span>${escapeHtml(a.ward)}</span>
            </div>
            <p class="record-desc"><strong>Purpose:</strong> ${escapeHtml(a.purpose)} (${escapeHtml(a.requestedAmount)})</p>
            <div class="record-note">${escapeHtml(a.remarks)}</div>
            ${renderPipeline(APP_STEPS, a.status)}
            <div style="margin-top:0.6rem">
              <button type="button" class="btn btn-sm btn-primary" data-edit-app="${escapeHtml(a.id)}">Verify / Approve</button>
            </div>
          </div>`
        )
        .join('')
    : '<p class="record-desc">No applications submitted yet.</p>';
}

function openModal(title, fieldsHtml, onSubmit) {
  document.getElementById('modalTitle').textContent = title;
  const form = document.getElementById('officialModalForm');
  form.innerHTML = fieldsHtml + `<div class="field full"><button type="submit" class="btn btn-primary btn-block">Save Official Update</button></div>`;
  state.modalSubmit = onSubmit;
  document.getElementById('officialModal').classList.remove('hidden');
}

function closeModal() {
  document.getElementById('officialModal').classList.add('hidden');
  state.modalSubmit = null;
}

async function refreshData() {
  state.data = await api('/api/overview');
  renderAll();
}

function enterConsole(officer) {
  state.officer = officer;
  sessionStorage.setItem('gramsetu_admin', JSON.stringify(officer));
  document.getElementById('officerBadge').textContent = `${officer.name} (${officer.role})`;
  document.getElementById('loginScreen').classList.add('hidden');
  document.getElementById('adminApp').classList.remove('hidden');
  refreshData().catch((err) => showToast('Failed to load portal data: ' + err.message, true));
}

function bindEvents() {
  document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = Object.fromEntries(new FormData(e.target).entries());
    try {
      const res = await api('/api/admin/login', { method: 'POST', body: JSON.stringify(payload) });
      enterConsole(res.officer);
      showToast(`Signed in as ${res.officer.name}`);
    } catch (err) {
      showToast(err.message, true);
    }
  });

  document.getElementById('logoutBtn').addEventListener('click', () => {
    sessionStorage.removeItem('gramsetu_admin');
    state.officer = null;
    document.getElementById('adminApp').classList.add('hidden');
    document.getElementById('loginScreen').classList.remove('hidden');
  });

  document.getElementById('refreshBtn').addEventListener('click', async () => {
    await refreshData();
    showToast('Synced latest citizen submissions');
  });

  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll('[data-jump]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.jump));
  });

  document.getElementById('quickTrackBtn').addEventListener('click', () => {
    const q = document.getElementById('quickTrackInput').value.trim().toLowerCase();
    const out = document.getElementById('quickTrackResult');
    if (!q || !state.data) {
      out.innerHTML = '<span style="color:var(--muted)">Enter a tracking ID.</span>';
      return;
    }
    const found =
      state.data.complaints.find((c) => c.id.toLowerCase() === q) ||
      state.data.civicIssues.find((i) => i.id.toLowerCase() === q) ||
      state.data.schemeApplications.find((a) => a.id.toLowerCase() === q);

    if (!found) {
      out.innerHTML = '<span style="color:var(--red)">No record found for that ID.</span>';
      return;
    }
    const label = found.subject || found.location || found.schemeTitle;
    out.innerHTML = `<strong>${escapeHtml(found.id)}</strong>: ${escapeHtml(label)} — <span class="badge ${statusBadge(found.status)}">${escapeHtml(found.status)}</span>`;
  });

  document.getElementById('publishSchemeForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = Object.fromEntries(new FormData(e.target).entries());
    try {
      const created = await api('/api/schemes', { method: 'POST', body: JSON.stringify(payload) });
      e.target.reset();
      showToast(`Published scheme ${created.id} to Citizen App`);
      await refreshData();
    } catch (err) {
      showToast(err.message, true);
    }
  });

  ['compSearch', 'compStatusFilter'].forEach((id) =>
    document.getElementById(id).addEventListener('input', renderComplaints)
  );
  ['civTypeFilter', 'civStatusFilter'].forEach((id) =>
    document.getElementById(id).addEventListener('change', renderCivic)
  );
  document.getElementById('schemeSearch').addEventListener('input', renderSchemes);
  document.getElementById('schemeCategoryFilter').addEventListener('change', renderSchemes);

  document.getElementById('modalCloseBtn').addEventListener('click', closeModal);
  document.getElementById('modalCloseBackdrop').addEventListener('click', closeModal);
  document.getElementById('officialModalForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (state.modalSubmit) {
      await state.modalSubmit(Object.fromEntries(new FormData(e.target).entries()));
    }
  });

  document.body.addEventListener('click', async (e) => {
    const compId = e.target.dataset.editComplaint;
    if (compId) {
      const item = state.data.complaints.find((c) => c.id === compId);
      openModal(
        `Update ${compId}`,
        `
        <div class="field full">
          <label>Status</label>
          <select name="status">${COMPLAINT_STEPS.map((s) => `<option ${s === item.status ? 'selected' : ''}>${s}</option>`).join('')}</select>
        </div>
        <div class="field full">
          <label>Assigned Officer</label>
          <input name="assignedOfficer" value="${escapeHtml(item.assignedOfficer)}" />
        </div>
        <div class="field full">
          <label>Resolution Remarks</label>
          <textarea name="remarks" rows="3">${escapeHtml(item.remarks)}</textarea>
        </div>`,
        async (form) => {
          await api(`/api/complaints/${encodeURIComponent(compId)}`, { method: 'PATCH', body: JSON.stringify(form) });
          closeModal();
          showToast(`Updated ${compId}`);
          await refreshData();
        }
      );
      return;
    }

    const wasteId = e.target.dataset.editWaste;
    if (wasteId) {
      const r = state.data.wasteRoutes.find((w) => w.id === wasteId);
      openModal(
        `Update ${r.ward}`,
        `
        <div class="field">
          <label>Status</label>
          <select name="status">${['Completed', 'In Transit', 'Delayed', 'Missed'].map((s) => `<option ${s === r.status ? 'selected' : ''}>${s}</option>`).join('')}</select>
        </div>
        <div class="field">
          <label>Actual Arrival Time</label>
          <input name="actualTime" value="${escapeHtml(r.actualTime)}" />
        </div>
        <div class="field">
          <label>Wet Waste (kg)</label>
          <input name="wetWasteKg" type="number" min="0" value="${r.wetWasteKg}" />
        </div>
        <div class="field">
          <label>Dry Waste (kg)</label>
          <input name="dryWasteKg" type="number" min="0" value="${r.dryWasteKg}" />
        </div>
        <div class="field full">
          <label>Households Covered (of ${r.totalHouseholds})</label>
          <input name="householdsCovered" type="number" min="0" max="${r.totalHouseholds}" value="${r.householdsCovered}" />
        </div>`,
        async (form) => {
          await api(`/api/waste/${encodeURIComponent(wasteId)}`, { method: 'PATCH', body: JSON.stringify(form) });
          closeModal();
          showToast(`Updated waste log for ${r.ward}`);
          await refreshData();
        }
      );
      return;
    }

    const missedId = e.target.dataset.resolveMissed;
    if (missedId) {
      await api(`/api/waste/missed/${encodeURIComponent(missedId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'Resolved' })
      });
      showToast(`Missed pickup ${missedId} marked resolved`);
      await refreshData();
      return;
    }

    const civId = e.target.dataset.editCivic;
    if (civId) {
      const item = state.data.civicIssues.find((c) => c.id === civId);
      openModal(
        `Dispatch ${civId}`,
        `
        <div class="field full">
          <label>Repair Stage</label>
          <select name="status">${CIVIC_STEPS.map((s) => `<option ${s === item.status ? 'selected' : ''}>${s}</option>`).join('')}</select>
        </div>
        <div class="field full">
          <label>Assigned Crew</label>
          <input name="assignedCrew" value="${escapeHtml(item.assignedCrew)}" />
        </div>
        <div class="field full">
          <label>Resolution Note</label>
          <textarea name="resolutionNote" rows="3">${escapeHtml(item.resolutionNote)}</textarea>
        </div>`,
        async (form) => {
          await api(`/api/civic/${encodeURIComponent(civId)}`, { method: 'PATCH', body: JSON.stringify(form) });
          closeModal();
          showToast(`Updated civic issue ${civId}`);
          await refreshData();
        }
      );
      return;
    }

    const appId = e.target.dataset.editApp;
    if (appId) {
      const item = state.data.schemeApplications.find((a) => a.id === appId);
      openModal(
        `Review Application ${appId}`,
        `
        <div class="field full">
          <label>Application Status</label>
          <select name="status">${APP_STEPS.map((s) => `<option ${s === item.status ? 'selected' : ''}>${s}</option>`).join('')}</select>
        </div>
        <div class="field full">
          <label>Verification Remarks</label>
          <textarea name="remarks" rows="3">${escapeHtml(item.remarks)}</textarea>
        </div>`,
        async (form) => {
          await api(`/api/schemes/applications/${encodeURIComponent(appId)}`, {
            method: 'PATCH',
            body: JSON.stringify(form)
          });
          closeModal();
          showToast(`Updated application ${appId}`);
          await refreshData();
        }
      );
    }
  });
}

(function init() {
  bindEvents();
  const saved = sessionStorage.getItem('gramsetu_admin');
  if (saved) {
    try {
      enterConsole(JSON.parse(saved));
    } catch {
      sessionStorage.removeItem('gramsetu_admin');
    }
  }
})();
