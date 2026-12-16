import { h } from 'preact';
import { addStyle } from './ui.js';
import { mount, unmount } from './ui/index.js';
import { sections, enc, registerSection } from './encyclopedia/api.js';
import { viewOf } from './encyclopedia/section-view.jsx';
import { faunaSection } from './bestiary-view.jsx';
import { EncyclopediaPanel } from './encyclopedia-view.jsx';

addStyle(`#bGrid{grid-auto-rows:max-content}
#bTabs{display:flex;gap:6px;padding:0 16px 8px;overflow-x:auto;overflow-y:hidden;flex:none;scrollbar-width:none;touch-action:pan-x;-webkit-overflow-scrolling:touch}
#bTabs::-webkit-scrollbar{display:none}
#bTabs button{flex:none;border-radius:999px !important;padding:7px 14px !important;font-size:14px;white-space:nowrap;display:inline-flex;align-items:baseline;gap:8px}
#bTabs button em{font-style:normal;font-size:11px;opacity:.65}
#bTabs button.on{background:#ffd21f !important;color:#06222f !important;border-color:#ffd21f !important}#bTabs button.on em{opacity:.75}
#bTabs[hidden]{display:none}
.bimgs.one{grid-template-columns:1fr;max-width:520px}.bfacts b{font-weight:600;opacity:.7;margin-right:5px}
.bmissing{display:grid;place-items:center;aspect-ratio:4/3;border-radius:10px;background:#ffffff0d;font-size:12px;opacity:.7;text-align:center;padding:0 12px}
@media (max-width:560px){#bTabs{padding:0 12px 8px}.bbar{padding:10px 12px !important}}`);

/**
 * The Encyclopedia: full-screen panel (#bestiary in index.html, filled by the Preact component in encyclopedia-view.jsx while it is open) with
 * a tab per section. Fauna is the Bestiary (src/bestiary.js, drawn by src/bestiary-view.jsx); every registerSection() (src/encyclopedia/api.js)
 * adds a tab drawn with the generic page layout (src/encyclopedia/section-view.jsx).
 */
export class Encyclopedia {
  constructor(bestiary, { toast, onCount } = {}) {
    this.api = { sections, enc, registerSection };   // for tests / plug-ins reaching the Encyclopedia through game.encyclopedia
    this.onCount = onCount || (() => {});
    enc.hooks.toast = toast || null;
    enc.hooks.wallet = bestiary.wallet || null;   // the hint shop of locked pages pays from the pearl wallet
    this.root = document.getElementById('bestiary');
    sections.register(faunaSection(bestiary));
    enc.onChange(() => this.updateCount());
    this.updateCount();
  }
  get isOpen() { return !this.root.hidden; }
  /** total unlocked pages over all tabs (the top-bar button's number) */
  get total() { return sections.list().reduce((n, s) => n + viewOf(s).count, 0); }
  updateCount() { this.onCount(this.total); }
  /** the Fauna's page count changed (called by the Bestiary); the open panel redraws itself from bus 'encyclopedia' */
  changed() { this.updateCount(); }
  open() {
    if (document.exitPointerLock && document.pointerLockElement) document.exitPointerLock();
    this.root.hidden = false;
    mount(this.root, h(EncyclopediaPanel, { close: () => this.close() }));
  }
  close() { unmount(this.root); this.root.hidden = true; }
}
