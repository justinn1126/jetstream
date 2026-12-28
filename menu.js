// Controller-, keyboard- and pointer-navigable menu screens.
export class Menu {
  constructor(root, sound) {
    this.root = root;
    this.sound = sound;
    this.stack = [];
    this.index = 0;
  }

  get open() { return this.stack.length > 0; }
  get screen() { return this.stack[this.stack.length - 1]; }

  // factory() returns { id, title, subtitle, items, extra, onBack, wide }
  push(factory) {
    if (this.screen) this.screen.index = this.index;
    this.stack.push({ factory, index: 0 });
    this.index = 0;
    this.render();
  }
  replace(factory) { this.stack = []; this.push(factory); }
  close() { this.stack = []; this.root.innerHTML = ''; this.root.hidden = true; }

  back() {
    const def = this.def;
    if (this.stack.length > 1) {
      this.stack.pop();
      this.index = this.screen.index;
      this.render();
      this.sound.blip();
    } else def?.onBack?.();
  }

  render() {
    const def = this.def = this.screen.factory();
    this.root.hidden = false;
    this.root.innerHTML = '';
    const panel = document.createElement('div');
    panel.className = 'panel' + (def.wide ? ' wide' : '');
    panel.dataset.screen = def.id;
    const h = document.createElement('h1'); h.textContent = def.title; panel.appendChild(h);
    if (def.subtitle) { const p = document.createElement('p'); p.className = 'sub'; p.textContent = def.subtitle; panel.appendChild(p); }
    if (def.extra) { const d = document.createElement('div'); d.className = 'extra'; d.innerHTML = def.extra; panel.appendChild(d); }
    const list = document.createElement('div'); list.className = 'items'; panel.appendChild(list);
    this.items = def.items;
    this.els = def.items.map((item, i) => {
      const b = document.createElement('button');
      b.className = 'item'; b.id = item.id || `item-${i}`; b.type = 'button';
      const label = document.createElement('span'); label.textContent = item.label; b.appendChild(label);
      if (item.value) {
        const v = document.createElement('span'); v.className = 'value'; v.textContent = `‹ ${item.value()} ›`; b.appendChild(v);
      }
      if (item.note) { const n = document.createElement('small'); n.textContent = item.note; b.appendChild(n); }
      b.addEventListener('click', (e) => {
        this.index = i;
        const left = item.change && e.clientX && e.clientX < b.getBoundingClientRect().left + b.offsetWidth * 0.5;
        this.activate(left ? -1 : 1);
      });
      b.addEventListener('pointerenter', () => { this.index = i; this.highlight(false); });
      list.appendChild(b);
      return b;
    });
    const foot = document.createElement('div');
    foot.className = 'foot';
    foot.textContent = 'D-pad / stick: move   ◀ ▶: change   Ⓐ / Enter: select   Ⓑ / Backspace: back';
    panel.appendChild(foot);
    this.root.appendChild(panel);
    this.index = Math.min(this.index, this.els.length - 1);
    this.highlight(true);
  }

  highlight(scroll) {
    this.els.forEach((el, i) => el.classList.toggle('focus', i === this.index));
    const el = this.els[this.index];
    if (el && scroll) el.scrollIntoView({ block: 'nearest' });
  }

  activate(dir) {
    const item = this.items[this.index];
    if (!item) return;
    this.sound.unlock();
    this.sound.blip();
    if (item.change) {
      item.change(dir);
      this.render();
    } else item.action?.();
  }

  update(input) {
    if (!this.open) return;
    if (input.nav.y) {
      this.index = (this.index + input.nav.y + this.els.length) % this.els.length;
      this.highlight(true);
      this.sound.blip();
    }
    if (input.nav.x && this.items[this.index]?.change) this.activate(input.nav.x);
    if (input.confirm) this.activate(1);
    else if (input.back) this.back();
  }
}
