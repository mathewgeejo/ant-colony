import type { FrameMsg, OverlayKind } from '../protocol.ts';
import { IS_SOLID, M, MATERIALS } from '../sim/materials.ts';
import { TerrainRaster, TILE, terrainHash as hash } from './terrain.ts';
import { AgentRaster } from './agents.ts';
import type { RGB } from './sprites.ts';

const GROUND = Uint8Array.from(MATERIALS, m => m.state === 'solid' && m.category === 'terrain' ? 1 : 0);
const backdropSolid = Uint8Array.from(MATERIALS, m => m.id !== M.WOOD && (IS_SOLID[m.id] || GROUND[m.id]) ? 1 : 0);
const marks: RGB[] = [[239, 181, 86], [116, 190, 211], [215, 128, 152], [165, 192, 109], [190, 160, 219]];
export class Renderer {
  ctx: CanvasRenderingContext2D;
  terrain = document.createElement('canvas');
  terrainCtx = this.terrain.getContext('2d')!;
  field = document.createElement('canvas');
  fieldCtx = this.field.getContext('2d')!;
  map = new Uint16Array(0);
  tint=new Uint32Array(0);private cellDetails=new Uint8Array(0);
  W = 512; H = 256;
  surface: Int16Array = new Int16Array(0);
  private ground: Int16Array = new Int16Array(0);
  private anchored = new Uint8Array(0); private fillQueue = new Int32Array(0);
  frame: FrameMsg | null = null;
  colonies: any[] = [];
  settlements: {x:number;y:number;name:string}[] = [];
  species: any[] = [];
  notes:{x:number;y:number;text:string}[]=[];
  route: number[] = [];
  zoom = 3; ox = 0; oy = 0;
  width = 0; height = 0;
  hover: { x: number; y: number } | null = null;
  brush = 3;
  preview:{x:number;y:number;x2:number;y2:number;kind:string}|null=null;
  editing = false;
  labels = true; patterns = false; lowDetail = false;
  cutaway=true;
  /** id of the kingdom the player watches over; its flag gets a crown */
  home = -1;
  private flagHits: { id: number; x: number; y: number; half: number }[] = [];
  private impact: {x: number; y: number; time: number} | null = null;
  showImpact(x: number, y: number) { this.impact = {x, y, time: performance.now()}; }
  kingdomAt(x: number, y: number) {
    for (let i = this.flagHits.length - 1; i >= 0; i--) {
      const flag = this.flagHits[i];
      if (Math.abs(x - flag.x) <= flag.half && y >= flag.y - 47 && y <= flag.y - 4) return flag.id;
    }
  }
  overview() {
    this.stopFly();
    this.zoom = Math.min(this.width / this.W, this.height / this.H);
    this.ox = (this.width - this.W * this.zoom) / 2;
    this.oy = (this.height - this.H * this.zoom) / 2;
  }
  private fly: { x: number; y: number; zoom: number; until: number } | null = null;
  private horizon = 0;
  private vignette: CanvasGradient | null = null; private vignetteKey = '';
  private calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  renderMs = 0; fps = 60; droppedFrames = 0;
  updateMs = 0;
  private raster: TerrainRaster | null = null;
  private terrainImage: ImageData | null = null;
  overlay: OverlayKind = 'none';
  overlayData: Uint8Array | null = null;
  private agentCanvas=document.createElement('canvas');
  private agentCtx=this.agentCanvas.getContext('2d')!;
  private agents:AgentRaster|null=null;
  private agentImage:ImageData|null=null;
  private lastAgentFrame=-1;
  private lastLowDetail=false;
  private prev = performance.now();
  private observer: ResizeObserver;
  constructor(public canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas.parentElement!);
    this.resize();
    requestAnimationFrame(this.draw);
  }
  resize() {
    const r = this.canvas.getBoundingClientRect();
    this.width = r.width; this.height = r.height;
    const d = Math.min(2, devicePixelRatio);
    this.canvas.width = Math.round(r.width * d); this.canvas.height = Math.round(r.height * d);
  }
  reset(W: number, H: number) {
    this.impact = null;
    this.W = W; this.H = H; this.map = new Uint16Array(W * H);
    this.tint=new Uint32Array(W*H);this.cellDetails=new Uint8Array(W*H);
    this.terrain.width = W * TILE; this.terrain.height = H * TILE;
    this.raster = new TerrainRaster(W,H);
    this.terrainImage = new ImageData(this.raster.data,W*TILE,H*TILE);
    this.terrainCtx.fillStyle = '#29251e'; this.terrainCtx.fillRect(0, 0, W * TILE, H * TILE);
    this.field.width = W; this.field.height = H;
    this.agents=new AgentRaster(W,H);this.agentImage=new ImageData(this.agents.data,W*3,H*3);
    this.agentCanvas.width=W*3;this.agentCanvas.height=H*3;this.lastAgentFrame=-1;
    this.overlayData = null; this.overlay = 'none'; this.frame = null; this.route = []; this.surface = new Int16Array(W); this.ground = new Int16Array(W).fill(H);
    this.anchored = new Uint8Array(W * H); this.fillQueue = new Int32Array(W * H); this.horizon = H * .45; this.fit();
  }
  /** Mean ground line: where the sky ends, the hills sit and the soil starts to darken with depth. */
  private findHorizon() {
    let sum = 0, n = 0;
    for (let x = 0; x < this.W; x++) if (this.ground[x] < this.H) { sum += this.ground[x]; n++; }
    this.horizon = Math.round(n ? sum / n : this.H * .45);
  }
  /** Glide the camera to a world cell. Any manual camera move cancels it. */
  flyTo(x: number, y: number, zoom = this.zoom) {
    if (this.calm) { this.zoom = zoom; this.ox = this.width / 2 - x * zoom; this.oy = this.height / 2 - y * zoom; return; }
    this.fly = { x, y, zoom, until: performance.now() + 1600 };
  }
  stopFly() { this.fly = null; }
  /**
   * Ground line per column for the cutaway backdrop: the top of solid material connected to the world floor.
   * Blocks dropped into the sky, falling grains and floating debris are not connected, so the air beneath
   * them stays open sky instead of being painted as an underground cavity.
   */
  private computeGround(out: Int16Array) {
    const { W, H, map } = this, seen = this.anchored, q = this.fillQueue;
    seen.fill(0); out.fill(H);
    let n = 0;
    for (let x = 0, k = (H - 1) * W; x < W; x++, k++) if (backdropSolid[map[k]]) { seen[k] = 1; q[n++] = k; }
    for (let h = 0; h < n; h++) {
      const k = q[h], x = k % W, y = (k - x) / W;
      if (y < out[x]) out[x] = y;
      if (x > 0 && !seen[k - 1] && (backdropSolid[map[k - 1]])) { seen[k - 1] = 1; q[n++] = k - 1; }
      if (x < W - 1 && !seen[k + 1] && (backdropSolid[map[k + 1]])) { seen[k + 1] = 1; q[n++] = k + 1; }
      if (y > 0 && !seen[k - W] && (backdropSolid[map[k - W]])) { seen[k - W] = 1; q[n++] = k - W; }
      if (y < H - 1 && !seen[k + W] && (backdropSolid[map[k + W]])) { seen[k + W] = 1; q[n++] = k + W; }
    }
  }
  fit() {
    this.fly = null;
    if(!this.cutaway){
      let x0=this.W,y0=this.H,x1=-1,y1=-1;
      for(let y=0;y<this.H;y++)for(let x=0;x<this.W;x++)if(this.map[y*this.W+x]!==M.AIR){x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y);}
      if(x1>=0){this.zoom=Math.min(8,this.width/(x1-x0+20),this.height/(y1-y0+20));this.ox=this.width/2-(x0+x1+1)/2*this.zoom;this.oy=this.height/2-(y0+y1+1)/2*this.zoom;return;}
    }
    // A phone shows a readable slice centred on the colony; wheel/buttons can reveal the full map.
    if (this.width < 600) {
      this.zoom = Math.max(3.5, this.height / this.H);
      const x = this.colonies.find(c=>c.alive)?.entrance.x ?? this.W*.45;
      this.ox = this.width/2 - x*this.zoom; this.oy = 0;
      return;
    }
    this.zoom = Math.max(1, Math.min(this.width / this.W, this.height / (this.H * .85)));
    this.ox = (this.width - this.W * this.zoom) / 2;
    this.oy = Math.max(0, (this.height - this.H * this.zoom) / 2);
  }
  focus(x: number, y: number) { this.fly = null; this.zoom = Math.max(5, this.zoom); this.ox = this.width / 2 - x * this.zoom; this.oy = this.height / 2 - y * this.zoom; }
  world(x: number, y: number) { return { x: Math.floor((x - this.ox) / this.zoom), y: Math.floor((y - this.oy) / this.zoom) }; }
  get minZoom() { return Math.max(.5, Math.min(this.width / this.W, this.height / this.H) * .9); }
  zoomAt(f: number, x = this.width / 2, y = this.height / 2) {
    this.fly = null;
    const wx = (x - this.ox) / this.zoom, wy = (y - this.oy) / this.zoom;
    this.zoom = Math.max(this.minZoom, Math.min(24, this.zoom * f));
    this.ox = x - wx * this.zoom; this.oy = y - wy * this.zoom;
  }
  /** Keeps the world on screen: centred when smaller than the view, otherwise edges stop a short margin inside. */
  clamp() {
    const pad = Math.min(96, this.width * .15), padY = Math.min(96, this.height * .15);
    const ww = this.W * this.zoom, wh = this.H * this.zoom;
    this.ox = ww + pad * 2 <= this.width ? (this.width - ww) / 2 : Math.min(pad, Math.max(this.width - ww - pad, this.ox));
    this.oy = wh + padY * 2 <= this.height ? (this.height - wh) / 2 : Math.min(padY, Math.max(this.height - wh - padY, this.oy));
  }
  showMinimap = true;
  private get minimapVisible() {
    const wholeMapVisible = this.zoom * this.W <= this.width + 1 && this.zoom * this.H <= this.height + 1;
    return this.showMinimap && !(this.home >= 0 && wholeMapVisible);
  }
  /** extra bottom clearance when HUD rows sit under the minimap */
  minimapLift = 0;
  get minimapRect() {
    const w = this.width < 600 ? 112 : 176, h = Math.max(24, Math.round(w * this.H / this.W));
    return { x: this.width - w - 12, y: this.height - h - (this.width < 600 ? 92 : 98) - this.minimapLift, w, h };
  }
  minimapAt(x: number, y: number) { if (!this.minimapVisible) return false; const m = this.minimapRect; return x >= m.x - 3 && x <= m.x + m.w + 3 && y >= m.y - 3 && y <= m.y + m.h + 3; }
  centerFromMinimap(x: number, y: number) {
    const m = this.minimapRect, wx = (x - m.x) / m.w * this.W, wy = (y - m.y) / m.h * this.H;
    this.fly = null; this.ox = this.width / 2 - wx * this.zoom; this.oy = this.height / 2 - wy * this.zoom;
  }
  accept(f: FrameMsg) {
    const start=performance.now();
    this.frame = f;
    if (f.surface) this.surface = f.surface;
    if(f.tints)for(let o=0;o<f.tints.length;o+=2)this.tint[f.tints[o]]=f.tints[o+1];
    let minX=this.W,minY=this.H,maxX=-1,maxY=-1;
    // excavated nest cells (detail bit 64) always read as tunnel, even where a shaft opens to the sky
    const draw=(x:number,y:number)=>{const k=y*this.W+x,m=this.map[k],q=this.cellDetails[k];if(this.raster!.cell(x,y,m,q,this.cutaway?(m===M.AIR&&q&64?0:this.ground[x]):this.H,this.tint[k])){minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);}};
    if (f.chunks) {
      const bytes = new Uint8Array(f.chunks), cw = Math.ceil(this.W / 16), cells:number[] = [];
      let o = 0, solidity = false;
      for (let c = 0; c < f.chunkCount; c++) {
        const ci = bytes[o] | bytes[o + 1] << 8; o += 2;
        const cx = ci % cw * 16, cy = Math.floor(ci / cw) * 16;
        for (let dy = 0; dy < 16; dy++) for (let dx = 0; dx < 16; dx++) {
          const m = bytes[o++] | bytes[o++] << 8, q = bytes[o++], x = cx + dx, y = cy + dy;
          if (x >= this.W || y >= this.H) continue;
          const prev = this.map[y * this.W + x];
          if (prev !== m && backdropSolid[prev] !== backdropSolid[m]) solidity = true;
          this.map[y * this.W + x] = m;
          this.cellDetails[y*this.W+x]=q;
          cells.push(x, y);
        }
      }
      // Tunnel backdrop only exists beneath real, anchored ground, so grains, drops and blocks in the sky never darken the air below them.
      const next = new Int16Array(this.W);
      if (solidity) this.computeGround(next); else next.set(this.ground);
      for (let x = 0; x < this.W; x++) {
        const old = this.ground[x], y = next[x]; if (old === y) continue;
        this.ground[x] = y; for (let yy = Math.min(old, y); yy < Math.max(old, y) && yy < this.H; yy++) draw(x, yy);
      }
      if (solidity) this.findHorizon();
      for (let k = 0; k < cells.length; k += 2) draw(cells[k], cells[k + 1]);
    }
    if(f.tints)for(let o=0;o<f.tints.length;o+=2){const k=f.tints[o];draw(k%this.W,(k/this.W)|0);}
    if(maxX>=0)this.terrainCtx.putImageData(this.terrainImage!,0,0,minX*TILE,minY*TILE,(maxX-minX+1)*TILE,(maxY-minY+1)*TILE);
    if (f.overlayKind !== this.overlay) { this.overlayData = null; this.overlay = f.overlayKind; this.fieldCtx.clearRect(0, 0, this.W, this.H); }
    if (f.overlay) {
      this.overlayData = f.overlay;
      const img = this.fieldCtx.createImageData(this.W, this.H);
      const colonyColors: RGB[] = [];
      for (const col of this.colonies) colonyColors[col.slot] = col.marking;
      for (let k = 0; k < f.overlay.length; k++) {
        const v = f.overlay[k]; if (!v) continue;
        let rgb = [85, 203, 221];
        if (this.overlay === 'temperature') rgb = [Math.min(255, v * 2), 160 - v / 3, Math.max(35, 255 - v)];
        else if (this.overlay === 'brood') rgb = v < 100 ? [255,248,214] : v < 180 ? [255,162,104] : [203,175,255];
        else if (this.overlay === 'tunnels') rgb = [115,215,176];
        else if (this.overlay === 'trait') rgb = [180,150,246];
        else if (this.overlay === 'trail') rgb = [213, 186, 255];
        else if(this.overlay==='charge')rgb=[255,223,98];
        else if(this.overlay==='dose')rgb=[194,230,103];
        else if (this.overlay === 'alarm' || this.overlay === 'mortality' || this.overlay === 'toxin') rgb = [255, 110, 114];
        else if (this.overlay === 'food') rgb = v < 120 ? [255, 209, 94] : v < 180 ? [245, 137, 114] : [191, 214, 121];
        else if (this.overlay === 'territory') rgb = colonyColors[v - 1] ?? marks[(v - 1) % marks.length];
        const z = k * 4; img.data[z] = rgb[0]; img.data[z + 1] = rgb[1]; img.data[z + 2] = rgb[2];
        img.data[z + 3] = this.overlay === 'territory' || this.overlay === 'food' || this.overlay === 'brood' ? 175 : 30 + v * .65;
      }
      this.fieldCtx.putImageData(img, 0, 0);
    }
    this.updateMs+=.1*(performance.now()-start-this.updateMs);
  }
  private draw = (time: number) => {
    const start = performance.now(), dt = time - this.prev; this.prev = time;
    if (dt > 40) this.droppedFrames++;
    this.fps += .04 * (1000 / Math.max(1, dt) - this.fps);
    const c = this.ctx, dpr = this.canvas.width / Math.max(1, this.width);
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.imageSmoothingEnabled = false;
    if (this.fly) {
      const t = this.fly, k = 1 - Math.exp(-Math.min(100, dt) / 150);
      const cx = (this.width / 2 - this.ox) / this.zoom, cy = (this.height / 2 - this.oy) / this.zoom;
      const nx = cx + (t.x - cx) * k, ny = cy + (t.y - cy) * k;
      this.zoom *= (t.zoom / this.zoom) ** k;
      this.ox = this.width / 2 - nx * this.zoom; this.oy = this.height / 2 - ny * this.zoom;
      if (time > t.until || (Math.abs(t.x - nx) < .3 && Math.abs(t.y - ny) < .3 && Math.abs(t.zoom - this.zoom) < .02)) this.fly = null;
    }
    this.clamp();
    c.fillStyle = '#17120d'; c.fillRect(0, 0, this.width, this.height);
    c.fillStyle = '#241c14'; for (let y = 0; y < this.height; y += 8) for (let x = (y / 8 & 1) * 8; x < this.width; x += 16) c.fillRect(x, y, 2, 2);
    const sx = Math.round(this.ox), sy = Math.round(this.oy), sw = Math.round(this.W * this.zoom), sh = Math.round(this.H * this.zoom);
    c.fillStyle = '#0b0806'; c.fillRect(sx - 4, sy - 4, sw + 8, sh + 8);
    c.fillStyle = '#5a4630'; c.fillRect(sx - 2, sy - 2, sw + 4, sh + 4);
    // The sky is scenery driven by the simulation clock: noon at dayPhase .5; the sun crosses the horizon where daylight is about a third (.18 and .82).
    const phase = this.frame?.dayPhase ?? .5, raining = !!this.frame?.raining;
    const light = this.cutaway ? (1 - Math.cos(2 * Math.PI * phase)) / 2 : 1;
    const dusk = this.cutaway ? Math.max(0, 1 - Math.abs(light - .3) / .3) : 0;
    const mix = (a: number[], b: number[], t: number) => a.map((v, k) => Math.round(v + (b[k] - v) * t));
    const css = (v: number[], a = 1) => `rgba(${v[0]},${v[1]},${v[2]},${a})`;
    let skyTop = mix(mix([20, 28, 66], [86, 150, 222], light), [92, 78, 140], dusk * .45);
    let skyLow = mix(mix([58, 70, 120], [188, 222, 236], light), [250, 164, 102], dusk * .75);
    if (raining) { skyTop = mix(skyTop, [70, 80, 96], .55); skyLow = mix(skyLow, [120, 130, 140], .55); }
    const hz = sy + this.horizon * this.zoom;
    const sky = c.createLinearGradient(0, sy, 0, Math.max(sy + 1, hz));
    sky.addColorStop(0, css(skyTop)); sky.addColorStop(1, css(skyLow));
    c.fillStyle = sky; c.fillRect(sx, sy, sw, sh);
    c.save(); c.beginPath(); c.rect(sx, sy, sw, sh); c.clip();
    if (this.cutaway) {
      // Stars, sun and moon hang in screen space, so they stay in view wherever the camera looks.
      const top = Math.max(sy, 0), span = Math.max(40, Math.min(hz - top - 30, this.height * .5));
      const disc = (cx: number, cy: number, r: number, px: number) => { for (let y = -r; y < r; y += px) { const w = Math.round(Math.sqrt(r * r - (y + px / 2) ** 2) / px) * px; if (w > 0) c.fillRect(Math.round(cx - w), Math.round(cy + y), w * 2, px); } };
      if (light < .4 && !raining) for (let k = 0; k < 90; k++) {
        const a = (.4 - light) / .4 * (this.calm ? .8 : .55 + .45 * Math.sin(time / 600 + k * 1.7)), s = hash(k, 23) > .85 ? 2 : 1;
        c.fillStyle = `rgba(236,238,255,${a.toFixed(2)})`; c.fillRect(Math.round(hash(k, 21) * this.width), Math.round(top + hash(k, 22) * (hz - top) * .92), s, s);
      }
      const day = (phase - .18) / .64, night = ((phase + .18) % 1) / .36;
      if (day > -.04 && day < 1.04 && !raining) {
        const x = this.width * (.06 + .88 * day), up = Math.sin(Math.PI * Math.max(0, Math.min(1, day))), y = hz - 14 - up * span;
        const core = mix([255, 150, 84], [255, 236, 166], Math.min(1, up * 1.6));
        c.fillStyle = css(core, .12); disc(x, y, 36, 4); c.fillStyle = css(core, .2); disc(x, y, 24, 4);
        c.fillStyle = css(core); disc(x, y, 14, 2); c.fillStyle = css(mix(core, [255, 252, 232], .6)); disc(x - 1, y - 1, 9, 2);
      }
      if (night > -.04 && night < 1.04) {
        const x = this.width * (.06 + .88 * night), y = hz - 14 - Math.sin(Math.PI * Math.max(0, Math.min(1, night))) * span;
        c.fillStyle = 'rgba(214,224,255,.1)'; disc(x, y, 26, 4);
        c.fillStyle = '#e9edd8'; disc(x, y, 12, 2);
        c.fillStyle = '#c3cbb9'; c.fillRect(Math.round(x - 6), Math.round(y - 2), 4, 4); c.fillRect(Math.round(x + 2), Math.round(y + 4), 2, 2); c.fillRect(Math.round(x + 1), Math.round(y - 7), 2, 2);
      }
    }
    c.translate(sx, sy); c.scale(this.zoom, this.zoom);
    const H0 = this.horizon;
    if (this.cutaway) {
      // Two far ridgelines sit behind the real terrain and slide a little with the camera.
      const cam = -this.ox / this.zoom;
      const ridge = (par: number, lift: number, a: number, f: number, b: number, g: number, color: number[]) => {
        c.fillStyle = css(color); c.beginPath();
        for (let x = 0; x < this.W; x++) {
          const ground = this.ground[x]; if (ground >= this.H) continue;
          const u = x + cam * par, y = Math.round(H0 - lift - a * Math.sin(u * f + 1.3) - b * Math.sin(u * g));
          if (y < ground) c.rect(x, y, 1, ground - y);
        }
        c.fill();
      };
      ridge(.22, 15, 8, .013, 4, .041, mix(mix([44, 54, 92], [150, 184, 206], light), [176, 128, 140], dusk * .5));
      ridge(.1, 6, 5, .023, 3, .067, mix(mix([30, 44, 58], [116, 160, 138], light), [122, 104, 112], dusk * .4));
    }
    // Pixel clouds are scenery. All plants, water, ants and underground material come from the simulation.
    const cloud = raining ? [96, 104, 118] : mix(mix([70, 80, 112], [250, 252, 246], light), [255, 196, 168], dusk * .6);
    const drift = this.calm ? 0 : time * .0011, n = Math.ceil(this.W / 70);
    for (let k = 0; k < n; k++) {
      const w = 15 + hash(k, 3) * 17, span = this.W + 80;
      const x = Math.round(((k * 83 + hash(k, 5) * 50 + drift * (.4 + hash(k, 7))) % span) - 40), y = Math.round(5 + hash(k, 1) * Math.max(8, H0 * .5));
      c.fillStyle = css(cloud, raining ? .8 : .4 + light * .4);
      c.fillRect(x, y, w, 3); c.fillRect(x + 3, y - 2, w - 7, 2); c.fillRect(x + Math.round(w * .3), y - 4, Math.round(w * .34), 2);
      c.fillStyle = css(mix(cloud, [60, 70, 100], .5), .3); c.fillRect(x + 2, y + 3, w - 4, 1);
    }
    c.drawImage(this.terrain, 0, 0, this.W, this.H);
    if (this.cutaway && H0 < this.H) {
      // Soil darkens with depth, so deep galleries read as deep.
      const depth = c.createLinearGradient(0, H0, 0, this.H);
      depth.addColorStop(0, 'rgba(10,6,3,0)'); depth.addColorStop(1, 'rgba(10,6,3,.4)');
      c.fillStyle = depth; c.fillRect(0, H0, this.W, this.H - H0);
    }
    // Living surface fringe follows the real terrain boundary.
    for (let x = 0; x < this.W; x++) {
      const y = this.surface[x], m = this.map[y * this.W + x];
      if (m === M.TOPSOIL || m === M.SOIL) { c.fillStyle = hash(x, 4) > .5 ? '#7e9954' : '#647f43'; c.fillRect(x, y, 1, 1); if (hash(x, 6) > .76) c.fillRect(x, y - 2, .5, 2); }
    }
    for (const col of this.colonies) {
      if (!col.alive) continue;
      for (const pile of col.storagePiles ?? []) {
        if (this.map[pile.y * this.W + pile.x] !== M.AIR) continue;
        const colors = pile.kind === 'sugar' ? ['#b47727','#ffdf76'] : pile.kind === 'protein' ? ['#9b4d42','#f4a186'] : ['#80733d','#dfcc88'];
        const count = Math.min(9, Math.ceil(Math.log2(1 + pile.units)));
        for (let n = 0; n < count; n++) {
          const x = pile.x + (n % 3) * .29, y = pile.y + .78 - Math.floor(n / 3) * .22;
          c.fillStyle = colors[n % 2]; c.fillRect(x, y, .32, .24);
        }
      }
    }
    if (this.overlay !== 'none') c.drawImage(this.field, 0, 0);
    if (this.patterns && this.overlay !== 'none') {
      c.fillStyle = '#fff8'; const f = this.overlayData;
      if (f) for (let y = 0; y < this.H; y += 4) for (let x = 0; x < this.W; x += 4) if (f[y * this.W + x] > 0) c.fillRect(x, y, 1, 1);
    }
    const f = this.frame;
    if (f) {
      for (let k = 0; k < f.broodCount; k++) {
        const o = k * 4, x = f.brood[o], y = f.brood[o + 1], stage = f.brood[o + 2] & 3;
        const bx = x + (k % 3) * .16, by = y + (k % 2) * .18;
        if (stage === 0) {
          c.fillStyle = '#fff4d9'; c.fillRect(bx, by, .55, .38);
        } else if (stage === 1) {
          c.fillStyle = '#eacb9b'; c.fillRect(bx - .3, by, .95, .45);
          c.fillStyle = '#fff1cc'; c.fillRect(bx - .4, by - .24, .38, .43); c.fillRect(bx + .18, by, .16, .35);
        } else {
          c.fillStyle = f.brood[o + 2] & 16 ? '#c49868' : '#d9b4a1'; c.fillRect(bx - .45, by - .14, 1.25, .55);
          c.fillStyle = '#f3d9aa'; c.fillRect(bx - .26, by - .26, .85, .19);
        }
      }
      if(this.lastAgentFrame!==f.id||this.lastLowDetail!==this.lowDetail){
        const old=this.agents!.bounds,x=old.x,y=old.y,w=old.w,h=old.h;
        this.agents!.draw(f,this.colonies,this.species,this.lowDetail);
        const b=this.agents!.bounds,x0=w?Math.min(x,b.x):b.x,y0=h?Math.min(y,b.y):b.y;
        const x1=Math.max(x+w,b.x+b.w),y1=Math.max(y+h,b.y+b.h);
        if(x1>x0&&y1>y0)this.agentCtx.putImageData(this.agentImage!,0,0,x0,y0,x1-x0,y1-y0);
        this.lastAgentFrame=f.id;this.lastLowDetail=this.lowDetail;
      }
      const ab=this.agents!.bounds;
      if(ab.w&&ab.h)c.drawImage(this.agentCanvas,ab.x,ab.y,ab.w,ab.h,ab.x/3,ab.y/3,ab.w/3,ab.h/3);
      // Seen from far away an ant is under a pixel, so each one also gets a dot in its kingdom's colour.
      if (this.zoom < 3.2 && !this.lowDetail) {
        const styles: string[] = []; for (const col of this.colonies) styles[col.slot] = `rgb(${col.marking})`;
        c.globalAlpha = Math.min(1, 3.2 - this.zoom) * .9;
        const s = Math.max(1, 2.2 / this.zoom);
        for (let k = 0, last = -1; k < f.antCount; k++) {
          const o = k * 7, slot = f.ants[o + 4] & 255;
          if (slot !== last) { c.fillStyle = styles[slot] ?? '#efb556'; last = slot; }
          c.fillRect(f.ants[o] + .5 - s / 2, f.ants[o + 1] + .5 - s / 2, s, s);
        }
        c.globalAlpha = 1;
      }
      if(f.selected>=0){const o=f.selected*7,x=f.ants[o]+.5,y=f.ants[o+1]+.5,r=2.6+(this.calm?0:.5*Math.sin(time/170));c.lineWidth=3/this.zoom;c.strokeStyle='#0b0806';c.strokeRect(x-r,y-r,r*2,r*2);c.lineWidth=1.5/this.zoom;c.strokeStyle='#ffd34d';c.strokeRect(x-r,y-r,r*2,r*2);}
      if (f.raining) { c.fillStyle = '#dcebf2aa'; for (let k = 0; k < 150; k++) { const x = hash(k, 12) * this.W, g = Math.max(8, Math.min(this.H, this.ground[x | 0])), y = (hash(k, 15) * g + time / 28) % g; c.fillRect(x, y, .35, 2.2); } }
    }
    if (light < 1) { c.fillStyle = `rgba(10,16,50,${(.24 * (1 - light)).toFixed(3)})`; c.fillRect(0, 0, this.W, this.H); }
    if (this.route.length) { c.strokeStyle = '#f5d28188'; c.lineWidth = .5; c.setLineDash([1, 1]); c.beginPath(); for (let k = 0; k < this.route.length; k += 2) k ? c.lineTo(this.route[k], this.route[k + 1]) : c.moveTo(this.route[k], this.route[k + 1]); c.stroke(); c.setLineDash([]); }
    if(this.preview){const p=this.preview;c.strokeStyle='#ffd34d';c.lineWidth=2/this.zoom;c.setLineDash([3/this.zoom*2,3/this.zoom*2]);if(p.kind==='line'){c.beginPath();c.moveTo(p.x+.5,p.y+.5);c.lineTo(p.x2+.5,p.y2+.5);c.stroke();}else c.strokeRect(Math.min(p.x,p.x2),Math.min(p.y,p.y2),Math.abs(p.x2-p.x)+1,Math.abs(p.y2-p.y)+1);c.setLineDash([]);}
    c.restore();
    if (this.impact) {
      const age = Math.max(0, time - this.impact.time);
      const x = Math.round(this.ox + (this.impact.x + .5) * this.zoom);
      const y = Math.round(this.oy + (this.impact.y + .5) * this.zoom);
      if (age >= 850) this.impact = null;
      else {
        c.save();
        c.globalAlpha = 1 - age / 850;
        if (!this.calm && age < 180) {
          const travel = 1 - age / 180;
          c.strokeStyle = '#f4a650'; c.lineWidth = 4;
          c.beginPath(); c.moveTo(x-190*travel-32,y-260*travel-45); c.lineTo(x-190*travel,y-260*travel); c.stroke();
        } else {
          c.strokeStyle = '#ffcd76'; c.lineWidth = 2;
          c.beginPath(); c.arc(x,y,this.calm ? 10 : 6+age*.045,0,Math.PI*2); c.stroke();
        }
        c.restore();
      }
    }
    const tag = (text: string, x: number, y: number, ink = '#f7ecd2') => {
      c.font = `700 ${this.width < 600 ? 11 : 12}px "Atkinson Hyperlegible", sans-serif`; const w = Math.round(c.measureText(text).width), l = Math.round(x - w / 2 - 6);
      c.fillStyle = '#0b0806'; c.fillRect(l - 2, y - 15, w + 16, 22); c.fillStyle = '#2a2119'; c.fillRect(l, y - 13, w + 12, 18);
      c.fillStyle = '#4a3a29'; c.fillRect(l, y - 13, w + 12, 2); c.fillStyle = ink; c.fillText(text, l + 6, y);
    };
    {
      // Corners fall away into shadow so the eye stays on the colony.
      const key = `${this.width}x${this.height}`, far = Math.max(this.width, this.height);
      if (key !== this.vignetteKey) { this.vignetteKey = key; this.vignette = c.createRadialGradient(this.width / 2, this.height / 2, far * .38, this.width / 2, this.height / 2, far * .78); this.vignette.addColorStop(0, 'rgba(6,4,2,0)'); this.vignette.addColorStop(1, 'rgba(6,4,2,.42)'); }
      c.fillStyle = this.vignette!; c.fillRect(0, 0, this.width, this.height);
    }
    // Region names of a generated world float in the sky like map lettering; lab notes keep their boxed tags.
    if (this.labels && this.cutaway && this.zoom >= 1.4) { c.font = '400 12px Silkscreen, monospace'; c.textAlign = 'center'; for (const note of this.notes) { const x = Math.round(this.ox + note.x * this.zoom), y = Math.round(this.oy + note.y * this.zoom) - 44; c.fillStyle = '#0b0806b0'; c.fillText(note.text, x + 1, y + 1); c.fillStyle = '#fff1c2d0'; c.fillText(note.text, x, y); } c.textAlign = 'left'; }
    else if(this.labels && !this.cutaway)for(const note of this.notes)tag(note.text,Math.round(this.ox+note.x*this.zoom),Math.round(this.oy+note.y*this.zoom),'#ffd34d');
    if (this.labels && this.zoom >= 4) for (const home of this.settlements) {
      tag(home.name, Math.round(this.ox + home.x*this.zoom), Math.round(this.oy + home.y*this.zoom)-12, '#c9dea0');
    }
    this.flagHits.length = 0;
    if (this.labels) for (const col of this.colonies) {
      if (!col.alive) continue;
      const x = Math.round(this.ox + col.entrance.x * this.zoom), y = Math.round(this.oy + col.entrance.y * this.zoom);
      c.fillStyle = '#0b0806'; c.fillRect(x - 1, y - 24, 4, 20); c.fillRect(x + 1, y - 24, 10, 8);
      c.fillStyle = `rgb(${col.marking})`; c.fillRect(x, y - 23, 2, 18); c.fillRect(x + 2, y - 23, 8, 6);
      const mine = col.id === this.home;
      const name = col.society?.kingdom?.replace(/^Kingdom of /, '') ?? col.name;
      const label = this.width < 600 && this.zoom < 2 ? name : `${name} · ${col.workers}`;
      tag(label, x, y - 32, mine ? '#ffc23d' : '#f7ecd2');
      this.flagHits.push({ id: col.id, x, y, half: c.measureText(label).width / 2 + 8 });
      if (mine) { c.fillStyle = '#0b0806'; c.fillRect(x - 8, y - 58, 18, 11); c.fillStyle = '#ffc23d'; c.fillRect(x - 6, y - 52, 14, 3); for (const dx of [-6, -1, 4]) c.fillRect(x + dx, y - 56, 4, 4); }
    }
    // Brush cursor in screen space: a dark and a light ring stay visible on sky, soil and water alike.
    if (this.hover && this.editing) {
      const x = Math.round(this.ox + (this.hover.x - this.brush) * this.zoom), y = Math.round(this.oy + (this.hover.y - this.brush) * this.zoom), s = Math.max(3, Math.round((this.brush * 2 + 1) * this.zoom));
      c.lineWidth = 3; c.strokeStyle = '#0b0806'; c.strokeRect(x - .5, y - .5, s + 1, s + 1);
      c.lineWidth = 1; c.strokeStyle = '#ffe9a8'; c.strokeRect(x - .5, y - .5, s + 1, s + 1);
      const cx = Math.round(this.ox + (this.hover.x + .5) * this.zoom), cy = Math.round(this.oy + (this.hover.y + .5) * this.zoom);
      c.fillStyle = '#0b0806'; c.fillRect(cx - 4, cy - 1, 8, 3); c.fillRect(cx - 1, cy - 4, 3, 8);
      c.fillStyle = '#ffe9a8'; c.fillRect(cx - 3, cy, 6, 1); c.fillRect(cx, cy - 3, 1, 6);
    }
    if (this.minimapVisible) {
      const m = this.minimapRect;
      c.fillStyle = '#0b0806'; c.fillRect(m.x - 4, m.y - 4, m.w + 8, m.h + 8);
      c.fillStyle = '#5a4630'; c.fillRect(m.x - 2, m.y - 2, m.w + 4, m.h + 4);
      c.fillStyle = '#b8c9be'; c.fillRect(m.x, m.y, m.w, m.h);
      c.drawImage(this.terrain, m.x, m.y, m.w, m.h);
      const vx = m.x + (-this.ox / this.zoom) / this.W * m.w, vy = m.y + (-this.oy / this.zoom) / this.H * m.h;
      const vw = this.width / this.zoom / this.W * m.w, vh = this.height / this.zoom / this.H * m.h;
      const x0 = Math.max(m.x, vx), y0 = Math.max(m.y, vy), x1 = Math.min(m.x + m.w, vx + vw), y1 = Math.min(m.y + m.h, vy + vh);
      if (x1 > x0 && y1 > y0 && (x1 - x0 < m.w - 1 || y1 - y0 < m.h - 1)) { c.lineWidth = 2; c.strokeStyle = '#0b0806'; c.strokeRect(x0 + 1, y0 + 1, x1 - x0 - 2, y1 - y0 - 2); c.lineWidth = 1; c.strokeStyle = '#ffd34d'; c.strokeRect(Math.round(x0) + .5, Math.round(y0) + .5, Math.round(x1 - x0) - 1, Math.round(y1 - y0) - 1); }
    }
    this.renderMs += .1 * (performance.now() - start - this.renderMs);
    requestAnimationFrame(this.draw);
  };
}
