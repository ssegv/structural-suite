let _overlay = null;

export function showExportDialog(scenarios, onExport) {
  closeExportDialog();

  _overlay = document.createElement('div');
  _overlay.className = 'modal-overlay';

  const box = document.createElement('div');
  box.className = 'modal-box';

  box.innerHTML = `
    <div class="modal-title">Export PDF Report</div>
    <div class="modal-body">
      <p class="modal-hint">Select scenarios to include in the export:</p>
      <label class="modal-select-all">
        <input type="checkbox" id="export-select-all" checked>
        <strong>Select All</strong>
      </label>
      <div class="modal-scenario-list" id="export-scenario-list">
        ${scenarios.map((sc) => `
          <label class="scenario-check-item">
            <input type="checkbox" class="export-sc-check" value="${sc.id}" checked>
            <span class="sc-check-name">${sc.name}</span>
            <span class="sc-check-status">${sc._solved ? '✓ solved' : '○ unsolved'}</span>
          </label>
        `).join('')}
      </div>
    </div>
    <div class="modal-footer">
      <button class="btn-secondary" id="export-cancel-btn">Cancel</button>
      <button class="btn-primary" id="export-confirm-btn">Export Selected</button>
    </div>
  `;

  _overlay.appendChild(box);
  document.body.appendChild(_overlay);

  // Select all toggle
  document.getElementById('export-select-all').addEventListener('change', e => {
    document.querySelectorAll('.export-sc-check').forEach(cb => cb.checked = e.target.checked);
  });

  document.getElementById('export-cancel-btn').addEventListener('click', closeExportDialog);
  _overlay.addEventListener('click', e => { if (e.target === _overlay) closeExportDialog(); });

  document.getElementById('export-confirm-btn').addEventListener('click', () => {
    const selected = [...document.querySelectorAll('.export-sc-check:checked')].map(cb => cb.value);
    closeExportDialog();
    if (selected.length > 0) onExport(selected);
  });
}

export function closeExportDialog() {
  if (_overlay) { _overlay.remove(); _overlay = null; }
}
