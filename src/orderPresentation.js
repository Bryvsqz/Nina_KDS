export function elapsedSeconds(createdAt, now) {
  return Math.max(0, Math.floor((now - Date.parse(createdAt)) / 1000));
}

export function formatElapsed(seconds) {
  const pad = value => String(value).padStart(2, '0');
  return `${pad(Math.floor(seconds / 60))}m ${pad(seconds % 60)}s`;
}

export function isDelayed(status, seconds) {
  return seconds >= 1800 && ['Pendiente', 'En preparación'].includes(status);
}

export function consolidateOrderNote(note, lines) {
  const legacy = lines.filter(line => typeof line.note === 'string' && line.note.trim())
    .map(line => `${line.name || 'Producto'}: ${line.note.trim()}`);
  return [typeof note === 'string' ? note.trim() : '', ...new Set(legacy)].filter(Boolean).join('\n');
}
