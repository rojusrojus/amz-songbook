import { useState } from 'react';
import { useApp } from '../App';

/** Pre-take checklist. Ticks reset each session (new day, or "New session"); the items are editable. */
export function Checklist({ onClose, tuning }: { onClose?: () => void; tuning?: string }) {
  const { settings, update } = useApp();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const items = settings.checklist;
  const set = (checklist: typeof items) => update({ checklist });
  const done = items.filter(i => i.done).length;

  return (
    <section className="panel checklist" aria-label="Pre-take checklist">
      <header className="row between">
        <h3>Before the take <span className="muted small">{done}/{items.length}</span></h3>
        <div className="row">
          <button className="small" onClick={() => set(items.map(i => ({ ...i, done: false })))}>New session</button>
          <button className="small" onClick={() => setEditing(e => !e)}>{editing ? 'Done editing' : 'Edit list'}</button>
          {onClose && <button className="small" onClick={onClose} aria-label="Close checklist">✕</button>}
        </div>
      </header>
      <ul>
        {items.map(i => (
          <li key={i.id} className={i.done ? 'done' : ''}>
            <label>
              <input type="checkbox" checked={i.done} onChange={() => set(items.map(x => (x.id === i.id ? { ...x, done: !x.done } : x)))} />
              {i.text}{tuning && /tun/i.test(i.text) ? <span className="muted"> — {tuning}</span> : null}
            </label>
            {editing && <button className="small" onClick={() => set(items.filter(x => x.id !== i.id))} aria-label={`Remove ${i.text}`}>Remove</button>}
          </li>
        ))}
      </ul>
      {editing && (
        <form className="row" onSubmit={e => { e.preventDefault(); if (text.trim()) { void set([...items, { id: `c${Date.now()}`, text: text.trim(), done: false }]); setText(''); } }}>
          <input value={text} onChange={e => setText(e.target.value)} placeholder="New item" aria-label="New checklist item" />
          <button type="submit">Add</button>
        </form>
      )}
    </section>
  );
}
