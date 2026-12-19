/* Data & Saves: export and import Copper's local settings, shortcuts and game saves. */
(function () {
  const btnExport = document.querySelector('#s-export');
  const btnImport = document.querySelector('#s-import');
  const fileInput = document.querySelector('#s-import-file');
  if (!btnExport || !btnImport || !fileInput) return;

  const isBackupKey = key => typeof key === 'string' && (
    key.startsWith('copper.') ||
    /^(?:game|games|zeli|arcade)(?:[._:-]|[A-Z]|$)/.test(key)
  );

  function collect() {
    const keys = {};
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!isBackupKey(key)) continue;
      const value = localStorage.getItem(key);
      if (typeof value === 'string') keys[key] = value;
    }
    return keys;
  }

  function dayStamp() {
    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function exportSaves() {
    const keys = collect();
    const payload = {
      app: 'copper',
      type: 'backup',
      version: 1,
      exportedAt: new Date().toISOString(),
      keys
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'copper-backup-' + dayStamp() + '.json';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('backup saved · ' + Object.keys(keys).length + ' keys', 2600);
  }

  function parseBackup(text) {
    let data;
    try { data = JSON.parse(text); } catch { return null; }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    if (data.app !== 'copper' || data.type !== 'backup' || data.version !== 1) return null;
    if (!data.keys || typeof data.keys !== 'object' || Array.isArray(data.keys)) return null;
    const keys = {};
    let count = 0;
    for (const [key, value] of Object.entries(data.keys)) {
      if (typeof key !== 'string' || !key || key.length > 512) return null;
      if (typeof value !== 'string' || value.length > 5_000_000) return null;
      keys[key] = value;
      count++;
    }
    return { keys, count };
  }

  async function importFile(file) {
    try {
      const parsed = parseBackup(await file.text());
      if (!parsed) {
        toast('not a valid Copper backup file', 4000);
        return;
      }
      for (const [key, value] of Object.entries(parsed.keys)) {
        try { localStorage.setItem(key, value); }
        catch {
          toast('could not save the backup in this browser', 4000);
          return;
        }
      }
      toast('imported ' + parsed.count + ' keys from backup', 3000);
      if (confirm('Saves restored (' + parsed.count + ' keys). Reload Copper now?')) location.reload();
    } catch {
      toast('could not read that backup file', 4000);
    }
  }

  btnExport.addEventListener('click', exportSaves);
  btnImport.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    if (file) await importFile(file);
    fileInput.value = '';
  });
})();
