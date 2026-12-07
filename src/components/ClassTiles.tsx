"use client";
// Row of class-type tiles under the hero (visual only). Clicking a tile sets the
// existing "class" filter on the schedule; it does not book or change anything.
const ICONS = [
  // bike
  <><circle cx="7" cy="17" r="4" /><circle cx="19" cy="17" r="4" /><path d="M7 17l4-8h5l3 8M11 9l-1-3H8" /></>,
  // person / balance
  <><circle cx="13" cy="5" r="2" /><path d="M13 8v6l-4 6M13 14l4 6M8 11h10" /></>,
  // heart pulse
  <><path d="M12 20s-7-4.4-7-10a4 4 0 017-2.6A4 4 0 0119 10c0 5.6-7 10-7 10z" /><path d="M7 12h3l1.5-2 2 4 1.5-2h2" /></>,
  // lightning
  <><path d="M13 3L6 14h6l-1 7 7-11h-6l1-7z" /></>,
  // dumbbell
  <><path d="M4 9v6M7 7v10M17 7v10M20 9v6M7 12h10" /></>,
];

export default function ClassTiles({ items, active, onPick }: {
  items: { name: string; description: string }[];
  active: string;
  onPick: (name: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className="class-tiles">
      {items.map((c, i) => (
        <button key={c.name} type="button" className={`class-tile${active === c.name ? " active" : ""}`}
          aria-pressed={active === c.name} onClick={() => onPick(c.name)}>
          <svg viewBox="0 0 24 24" className="class-tile-icon" aria-hidden="true">{ICONS[i % ICONS.length]}</svg>
          <span className="class-tile-name">{c.name}</span>
          <span className="class-tile-desc">{c.description}</span>
        </button>
      ))}
    </div>
  );
}
