import { BESTIARY } from './species.js';
import { bus } from './bus.js';
import { rate, grantFor } from './stars.js';
import { t, nameOf } from './i18n.js';

const KEY = 'drift-bestiary';
const load = (k) => { try { return JSON.parse(localStorage.getItem(k) || '{}'); } catch { return {}; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };

const STAR = '\u2605';

/**
 * Discovered pages: { id: { t, img (jpeg data URL cropped from the snapshot), frac (how big the animal is in that picture),
 * stars (1..3, highest earned; saves from before stars existed count as 1), istar (stars the shown picture earned) } }.
 * A later snapshot replaces the picture if it earned more stars, or the same stars with the animal shown larger.
 * Research grants (pearls) are paid once per page unlock / star: stars never decrease, so a star is never paid twice.
 */
export class Bestiary {
  constructor(onCount, wallet) {
    this.found = load(KEY); this.onCount = onCount; this.wallet = wallet;
    for (const f of Object.values(this.found)) { f.stars = f.stars || 1; f.istar = f.istar || 1; }   // pre-star saves: one star, no retroactive grants
    onCount(this.count);
  }
  // ---- Encyclopedia tab "Fauna": the shell (src/encyclopedia.js) lists it, src/bestiary-view.jsx draws the grid and the pages (re-rendered by bus 'encyclopedia') ----
  get count() { return BESTIARY.filter((s) => this.found[s.id]).length; }
  /**
   * Record animals seen on a snapshot. spots: [{ id, frac, crop: () => dataURL }]; shot: the Photo-shot descriptor (optional).
   * Pays research grants (once per page / star) and returns short notes for the toast, e.g. 'New page: Grey reef shark +◎135'.
   */
  record(spots, shot) {
    const notes = [], grants = [], touched = []; let fresh = false;
    for (const sp of spots) {
      const sd = (shot && shot.spots && shot.spots.find((o) => o.id === sp.id)) || {}, spot = { ...sp, ...sd, frac: sd.frac ?? sp.frac };
      const species = BESTIARY.find((s) => s.id === sp.id), name = species?.name || sp.id;
      const stars = rate(spot, shot, species), old = this.found[sp.id];
      const better = !old || stars > old.istar || (stars === old.istar && sp.frac > old.frac);
      const have = old ? old.stars : 0, now = Math.max(have, stars);
      if (!better && now === have) continue;
      const entry = old ? { ...old } : { t: Date.now(), frac: sp.frac, img: '', stars: 1, istar: 1 };
      if (better) { entry.frac = sp.frac; entry.istar = stars; entry.img = sp.crop(); }
      entry.stars = now; this.found[sp.id] = entry; touched.push([entry, old ? old.img : '']);
      if (!old) fresh = true;
      if (now > have) {
        let grant = 0; for (let k = have + 1; k <= now; k++) grant += grantFor(species || { value: 0 }, k);
        grants.push({ id: sp.id, stars: now, grant, fresh: !old, note: !old ? t('New page: {name} +\u25CE{grant}', { name: nameOf('fauna', sp.id, name), grant }) : t('{name} {stars} +\u25CE{grant}', { name: nameOf('fauna', sp.id, name), stars: STAR.repeat(now), grant }) });
      }
    }
    if (!touched.length) return notes;
    if (!save(KEY, this.found)) { for (const [e, img] of touched) e.img = img; save(KEY, this.found); }   // storage full: keep the old pictures
    bus.emit('encyclopedia');   // the open Encyclopedia redraws (new page, picture or stars)
    // the new star levels are persisted BEFORE paying, so a grant can never be paid twice
    for (const g of grants) { if (this.wallet && g.grant) this.wallet.add(g.grant); notes.push(g.note); bus.emit('stars', { id: g.id, stars: g.stars, grant: g.grant, fresh: g.fresh }); }
    if (fresh) this.onCount(this.count);
    return notes;
  }
  summary() {
    const stars = BESTIARY.reduce((n, s) => n + (this.found[s.id]?.stars || 0), 0);
    return t('{n} / {total} discovered · {stars} / {max} \u2605', { n: this.count, total: BESTIARY.length, stars, max: BESTIARY.length * 3 });
  }
}
