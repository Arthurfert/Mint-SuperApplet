const St = imports.gi.St;
const GLib = imports.gi.GLib;
const Draw = require('./lib/draw');
const SummaryPage = require('./lib/popup-summary').SummaryPage;
const OverviewPage = require('./lib/popup-overview').OverviewPage;
const BatteryPage = require('./lib/popup-battery').BatteryPage;
const MediaPage = require('./lib/popup-media').MediaPage;

var Dashboard = class Dashboard {
    constructor(applet) {
        this.applet = applet;
        this.w = 520;
        this.h = 340;
        this.pageIndex = 0;
        // Width of the invisible edge hover zone (logical px) that reveals an arrow.
        this.EDGE_ZONE = 56;
        this.area = new St.DrawingArea({ reactive: true, track_hover: true });
        this.area.connect('repaint', () => this._paint(this.area));

        // True overlay: plain fixed-layout container where the drawing area
        // keeps its full configured size and the arrows are explicitly
        // positioned above the content at the left/right edges, taking no
        // layout space of their own.
        this.container = new St.Widget({
            style_class: 'msa-pages',
            x_expand: true,
            y_expand: true,
            reactive: true,
            track_hover: true,
            can_focus: true
        });
        this.container.add_actor(this.area);

        this.navLeft = this._makeNavButton('go-previous-symbolic', '‹',
            'msa-nav-left', () => this._onArrowClicked(() => this.prevPage()));
        this.navRight = this._makeNavButton('go-next-symbolic', '›',
            'msa-nav-right', () => this._onArrowClicked(() => this.nextPage()));
        if (this.navLeft) this.container.add_actor(this.navLeft);
        if (this.navRight) this.container.add_actor(this.navRight);

        // Mouse tracking for edge-hover reveal
        this._navHoverLeft = false;
        this._navHoverRight = false;
        this._lastZonePress = 0;
        // Volume-bar drag state for the media page.
        this._volDrag = false;
        this._setupEdgeTracking();

        // Shared top-bar geometry: the labelled page tabs are identical on
        // every page and stay static while only the body below them slides.
        this._headerGeom = { m: 12, h: 36, gap: 8 };
        // Page-switch slide animation + popup-open reveal animation.
        // Durations in ms; tuned to feel snappy without getting in the way.
        this._animDur = 260;
        this._revealDur = 220;
        this._revealTravel = 14;
        this._anim = null; // { fromId, fromIdx, toId, toIdx, dir, start }
        this._animTimer = null;
        this._reveal = null; // { start }
        this._revealTimer = null;
        // Marquee state for long media titles (see _drawMarqueeText).
        this._marqueeOpen = false;
        this._marqueeNeeded = false;
        this._marqueeTimer = null;
        this._marqueeStart = 0;
        this._marqueeKey = null;

        this._relayout();
        this._updateNav();
    }

    get actor() {
        return this.container;
    }

    _setupEdgeTracking() {
        let c = this.container;
        if (!c) return;
        try {
            c.connect('motion-event', (actor, event) => {
                // A volume drag on the media page takes over motion events.
                if (this._volDrag) {
                    this._mediaDragTo(event);
                    return;
                }
                this._checkEdgeHover(event);
            });
            c.connect('button-release-event', (actor, event) => {
                if (this._volDrag) {
                    this._volDrag = false;
                    return true;
                }
                return false;
            });
            c.connect('leave-event', () => {
                this._setNavHover(false, false);
            });
            // Turn the page on press, not on release: the popup menu can
            // swallow button-release (which St.Button needs for 'clicked'),
            // and this makes the whole edge strip clickable, not just the
            // 34px circle. Returning true stops the menu from acting on it.
            c.connect('button-press-event', (actor, event) => {
                return this._handlePress(event);
            });
            c.connect('key-press-event', (actor, event) => {
                return this._handleKeyPress(event);
            });
        } catch (e) { /* ignore */ }
        // NOTE: the arrows are intentionally non-reactive (see _makeNavButton):
        // pointer events pass straight through them to the container, so no
        // per-button hover handlers are needed here.
    }

    _eventPoint(event) {
        // Container-local logical [x, y] for an event, or null if unmappable.
        // get_coords() is in stage coordinates; map them onto the container.
        if (!event || !this.container) return null;
        let coords = null;
        try {
            coords = event.get_coords();
        } catch (e) { return null; }
        if (!coords || coords.length < 2) return null;
        let point = null;
        try {
            point = this.container.transform_stage_point(coords[0], coords[1]);
        } catch (e) { return null; }
        if (!point || !point[0]) return null;
        let scale = global.ui_scale || 1;
        return [point[1] / scale, point[2] / scale];
    }

    _localX(event) {
        let p = this._eventPoint(event);
        return p ? p[0] : null;
    }

    _localY(event) {
        let p = this._eventPoint(event);
        return p ? p[1] : null;
    }

    _checkEdgeHover(event) {
        let x = this._localX(event);
        if (x === null) return;
        let leftHover = x < this.EDGE_ZONE;
        let rightHover = x > this.w - this.EDGE_ZONE;
        if (leftHover !== this._navHoverLeft || rightHover !== this._navHoverRight) {
            this._setNavHover(leftHover, rightHover);
        }
    }

    _grabKeyFocus() {
        try {
            if (this.container && typeof this.container.grab_key_focus === 'function')
                this.container.grab_key_focus();
        } catch (e) { /* keyboard nav just won't engage */ }
    }

    _handleKeyPress(event) {
        if (!event || this.getPageCount() <= 1) return false;
        let sym = 0;
        try { sym = event.get_key_symbol(); } catch (e) { return false; }
        // Keypad arrows produce distinct keysyms; treat them the same.
        let left = [0xff51, 0xff96]; // Left, KP_Left
        let right = [0xff53, 0xff98]; // Right, KP_Right
        try {
            let Clutter = imports.gi.Clutter;
            left = [Clutter.KEY_Left, Clutter.KEY_KP_Left];
            right = [Clutter.KEY_Right, Clutter.KEY_KP_Right];
        } catch (e) { /* fall back to the raw keysyms above */ }
        if (left.indexOf(sym) >= 0) {
            this.prevPage();
            return true;
        }
        if (right.indexOf(sym) >= 0) {
            this.nextPage();
            return true;
        }
        // Space toggles play/pause while the media page is showing.
        let space = 0x20;
        try {
            let Clutter = imports.gi.Clutter;
            space = Clutter.KEY_space;
        } catch (e) { /* fall back to the raw keysym above */ }
        if (sym === space) {
            try {
                let page = this.currentPage();
                if (page && page.id === 'media' && this.applet && this.applet.media) {
                    this.applet.media.playPause();
                    return true;
                }
            } catch (e) { /* ignore */ }
        }
        return false;
    }

    _onMediaControl(action) {
        // Dispatch a media-page control hit. Returns true when handled.
        try {
            let monitor = this.applet && this.applet.media;
            let vol = this.applet && this.applet.outputVolume;
            if (action === 'prev' && monitor) {
                monitor.previous();
                return true;
            }
            if (action === 'play' && monitor) {
                monitor.playPause();
                return true;
            }
            if (action === 'next' && monitor) {
                monitor.next();
                return true;
            }
            if (action === 'mute' && vol) {
                vol.toggleMute();
                return true;
            }
            if (action && action.vol && vol) {
                // Volume drag starts; motion events take it from here.
                this._volDrag = true;
                return true;
            }
        } catch (e) { /* ignore */ }
        return false;
    }

    _mediaPressHit(event) {
        // Hit-test media controls when the media page is showing. Runs
        // before the edge-zone page switch so interior controls win.
        try {
            let page = this.currentPage();
            if (!page || page.id !== 'media') return false;
            let p = this._eventPoint(event);
            if (!p) return false;
            let action = this._mediaHitTest(p[0], p[1]);
            if (!action) return false;
            if (action.vol && this.applet && this.applet.outputVolume) {
                let f = this._mediaVolFractionFromY(p[1]);
                if (f !== null)
                    this.applet.outputVolume.setFraction(f);
            }
            return this._onMediaControl(action);
        } catch (e) { return false; }
    }

    _mediaDragTo(event) {
        try {
            let page = this.currentPage();
            if (!page || page.id !== 'media') {
                this._volDrag = false;
                return;
            }
            let p = this._eventPoint(event);
            if (!p) return;
            let f = this._mediaVolFractionFromY(p[1]);
            if (f !== null && this.applet && this.applet.outputVolume) {
                this.applet.outputVolume.setFraction(f);
                this.queueRepaint();
            }
        } catch (e) { /* ignore */ }
    }

    _handlePress(event) {
        if (!event) return false;
        // Any click inside the popup (re)focuses it for arrow-key nav.
        this._grabKeyFocus();
        let button = 1;
        try { button = event.get_button(); } catch (e) { /* assume primary */ }
        if (button !== 1) return false;
        let x = this._localX(event);
        let y = this._localY(event);
        // Tabs live above the content and take precedence over the
        // edge strips when the pointer is inside the header.
        if (x !== null && y !== null) {
            let tab = this._tabHitTest(x, y);
            if (tab !== null) {
                this.setPage(tab);
                return true;
            }
        }
        if (this._mediaPressHit(event)) return true;
        if (this.getPageCount() <= 1) return false;
        if (x === null) return false;
        if (x < this.EDGE_ZONE) {
            this._lastZonePress = Date.now();
            this.prevPage();
            return true;
        }
        if (x > this.w - this.EDGE_ZONE) {
            this._lastZonePress = Date.now();
            this.nextPage();
            return true;
        }
        return false;
    }

    _onArrowClicked(action) {
        // The zone press above already turned the page on button-press; a
        // mouse 'clicked' (press+release) arriving right after would turn it
        // twice, i.e. back to where it started. Ignore those, but still honor
        // keyboard-activated clicks, which have no preceding zone press.
        if (this._lastZonePress && Date.now() - this._lastZonePress < 600) return;
        action();
    }

    _showNavButton(btn, show) {
        if (!btn) return;
        try {
            btn.opacity = show ? 255 : 0;
        } catch (e) { /* ignore */ }
    }

    _setNavHover(left, right) {
        // No arrows at all in single-page mode.
        if (this.getPageCount() <= 1) {
            left = false;
            right = false;
        }
        this._navHoverLeft = left;
        this._navHoverRight = right;
        this._showNavButton(this.navLeft, left);
        this._showNavButton(this.navRight, right);
    }

    _positionNavButtons() {
        // Explicitly pin the arrows to the left/right edges, vertically
        // centered. (Layout-manager alignment proved unreliable here, so we
        // place them by hand; the container uses a fixed layout.)
        let s = global.ui_scale || 1;
        let W = Math.round(this.w * s);
        let H = Math.round(this.h * s);
        let margin = Math.round(10 * s);
        let pairs = [[this.navLeft, 'left'], [this.navRight, 'right']];
        for (let [btn, side] of pairs) {
            if (!btn) continue;
            let natW = 0, natH = 0;
            try {
                let [, nW] = btn.get_preferred_width(-1);
                let [, nH] = btn.get_preferred_height(nW);
                natW = nW;
                natH = nH;
            } catch (e) { /* fall back below */ }
            if (!natW || !isFinite(natW)) natW = Math.round(34 * s);
            if (!natH || !isFinite(natH)) natH = Math.round(34 * s);
            let bx = side === 'left' ? margin : Math.max(margin, W - natW - margin);
            let by = Math.max(0, Math.round((H - natH) / 2));
            try { btn.set_size(natW, natH); } catch (e) { /* ignore */ }
            try { btn.set_position(bx, by); } catch (e) { /* ignore */ }
        }
    }

    _makeNavButton(iconName, fallbackLabel, extraClass, onClick) {
        // The arrow is a purely visual indicator: it stays non-reactive so
        // presses landing on its pixels bubble up to the container, which
        // turns the page in _handlePress. (A reactive St.Button would consume
        // the press for its own click synthesis while the menu eats the
        // release, so 'clicked' would never fire.)
        let btn = null;
        try {
            btn = new St.Button({
                style_class: 'msa-nav-btn ' + extraClass,
                reactive: false,
                can_focus: false,
                track_hover: false,
                opacity: 0 // hidden by default, shown on edge hover
            });
        } catch (e) {
            return null;
        }
        let added = false;
        try {
            let icon = new St.Icon({
                icon_name: iconName,
                icon_size: 20,
                style_class: 'msa-nav-icon'
            });
            if (typeof btn.set_child === 'function') {
                btn.set_child(icon);
                added = true;
            } else if (typeof btn.add_actor === 'function') {
                btn.add_actor(icon);
                added = true;
            }
        } catch (e) { /* fall back to label */ }
        if (!added) {
            try {
                if (typeof btn.set_label === 'function')
                    btn.set_label(fallbackLabel);
                else {
                    let lbl = new St.Label({ text: fallbackLabel, style_class: 'msa-nav-icon' });
                    btn.add_actor(lbl);
                }
            } catch (e) { /* ignore */ }
        }
        try {
            btn.connect('clicked', onClick);
        } catch (e) { /* ignore */ }
        return btn;
    }

    _pages() {
        // Summary is the default landing page; battery and media pages are
        // optional via settings.
        let pages = [{ id: 'summary', title: 'Summary' }, { id: 'overview', title: 'System' }];
        if (this.applet.showBatteryPage !== false)
            pages.push({ id: 'battery', title: 'Battery' });
        pages.push({ id: 'media', title: 'Media' });
        return pages;
    }

    getPageCount() {
        return this._pages().length;
    }

    currentPage() {
        let pages = this._pages();
        if (this.pageIndex < 0) this.pageIndex = 0;
        if (this.pageIndex >= pages.length) this.pageIndex = pages.length - 1;
        return pages[this.pageIndex] || pages[0];
    }

    setPage(i, opts) {
        opts = opts || {};
        // Leaving the page ends any volume drag in progress.
        this._volDrag = false;
        let n = this.getPageCount();
        if (n <= 0) return;
        let target = ((i % n) + n) % n;
        // When a switch animation is already running, pageIndex already
        // points at its target, so continue from there to avoid jumps.
        let base = this._anim ? this._anim.toIdx : this.pageIndex;
        if (target === base && !this._anim) {
            this.pageIndex = target;
            this._updateNav();
            this.queueRepaint();
            return;
        }
        let pages = this._pages();
        let dir = opts.dir || 0;
        if (!dir) {
            let fwd = (target - base + n) % n;
            let bwd = (base - target + n) % n;
            dir = fwd <= bwd ? 1 : -1;
        }
        let fromId = pages[base] ? pages[base].id : pages[this.pageIndex].id;
        let toId = pages[target].id;
        this.pageIndex = target;
        this._updateNav();
        if (n > 1 && fromId !== toId && !opts.instant) {
            this._startPageAnim(fromId, base, toId, target, dir);
        } else {
            this._cancelPageAnim();
            this.queueRepaint();
        }
    }

    nextPage() {
        this.setPage((this._anim ? this._anim.toIdx : this.pageIndex) + 1, { dir: 1 });
    }

    prevPage() {
        this.setPage((this._anim ? this._anim.toIdx : this.pageIndex) - 1, { dir: -1 });
    }

    _easeOutCubic(t) {
        if (t <= 0) return 0;
        if (t >= 1) return 1;
        return 1 - Math.pow(1 - t, 3);
    }

    _setRevealOpacity(v) {
        try {
            if (this.container) this.container.opacity = v;
        } catch (e) { /* ignore */ }
    }

    _startPageAnim(fromId, fromIdx, toId, toIdx, dir) {
        this._anim = {
            fromId: fromId,
            fromIdx: fromIdx,
            toId: toId,
            toIdx: toIdx,
            dir: dir >= 0 ? 1 : -1,
            start: Date.now()
        };
        this._ensureAnimTimer();
        this.queueRepaint();
    }

    _cancelPageAnim() {
        this._volDrag = false;
        this._anim = null;
        if (this._animTimer) {
            try { GLib.source_remove(this._animTimer); } catch (e) { /* ignore */ }
            this._animTimer = null;
        }
    }

    _ensureAnimTimer() {
        if (this._animTimer) return;
        try {
            this._animTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 16, () => {
                let done = true;
                try {
                    let now = Date.now();
                    if (this._anim && now - this._anim.start < this._animDur)
                        done = false;
                    // Drive the reveal fade here, NOT in _paint: an actor at
                    // opacity 0 is culled from paint traversal, so a fade
                    // driven by paint callbacks would never begin.
                    if (this._reveal) {
                        let t = (now - this._reveal.start) / this._revealDur;
                        if (t >= 1) {
                            this._reveal = null;
                            this._setRevealOpacity(255);
                        } else {
                            done = false;
                            this._setRevealOpacity(t > 0 ? Math.round(this._easeOutCubic(t) * 255) : 0);
                        }
                    }
                    this.queueRepaint();
                } catch (e) { /* ignore */ }
                if (done) {
                    this._anim = null;
                    this._reveal = null;
                    this._animTimer = null;
                    try { this.queueRepaint(); } catch (e) { /* ignore */ }
                    return false;
                }
                return true;
            });
        } catch (e) { /* no animation without a main loop */ }
    }

    // Graceful unveil played when the popup opens: content fades in while
    // rising slightly into place. Refresh ticks use queueRepaint() and never
    // trigger this. opts.duration (ms) sets the pace; 0 (or missing) is
    // instant. Only our own container's opacity is touched here, never the
    // menu shell actor (Cinnamon animates that one itself).
    onPopupOpened(opts) {
        let dur = opts && isFinite(Number(opts.duration)) ? Math.round(Number(opts.duration)) : 0;
        if (dur > 0) {
            this._revealDur = Math.min(1000, dur);
            this._setRevealOpacity(0);
            this._reveal = { start: Date.now() };
            this._ensureAnimTimer();
        } else {
            this._reveal = null;
            this._setRevealOpacity(255);
        }
        // Focus the popup so Left/Right arrows switch pages while open.
        this._grabKeyFocus();
        this._marqueeOpen = true;
        this._marqueeStart = Date.now();
        this._marqueeKey = null;
        this.queueRepaint();
    }

    // Called when the popup closes so the marquee repaint loop stops with it.
    onPopupClosed() {
        this._marqueeOpen = false;
        this._marqueeKey = null;
        if (this._marqueeTimer) {
            try { GLib.source_remove(this._marqueeTimer); } catch (e) { /* ignore */ }
            this._marqueeTimer = null;
        }
    }

    _paintPageById(ctx, area, W, H, id, skipHeader) {
        if (id === 'summary')
            this._paintSummary(ctx, area, W, H, skipHeader);
        else if (id === 'battery')
            this._paintBattery(ctx, area, W, H, skipHeader);
        else if (id === 'media')
            this._paintMedia(ctx, area, W, H, skipHeader);
        else
            this._paintOverview(ctx, area, W, H, skipHeader);
    }

    _updateNav() {
        // Overlay buttons take no layout space; just re-apply hover visibility
        // (and hide everything in single-page mode).
        this._setNavHover(this._navHoverLeft, this._navHoverRight);
        // Clamp page index when the battery page is toggled off.
        this.currentPage();
    }

    _relayout() {
        // A size change mid-flight would skew offsets; snap to the target.
        this._cancelPageAnim();
        this.w = this.applet.popupWidth || 520;
        this.h = this.applet.popupHeight || 340;
        // The drawing area keeps the configured size so the existing
        // overview layout is pixel-identical; nav arrows float above it.
        this.area.width = Math.max(1, Math.round(this.w * global.ui_scale));
        this.area.height = Math.max(1, Math.round(this.h * global.ui_scale));
        this._positionNavButtons();
        this._updateNav();
        this.area.queue_repaint();
    }

    queueRepaint() {
        this.area.queue_repaint();
    }

    _measureText(area, text, opts) {
        let layout = area.create_pango_layout(text);
        let desc = imports.gi.Pango.font_description_from_string(
            (opts.font || 'Sans') + ' ' + (opts.weight || 'normal') + ' ' + (opts.size || 10) + 'px');
        layout.set_font_description(desc);
        return layout.get_pixel_size();
    }

    _drawText(area, ctx, text, x, y, hex, opts) {
        opts = opts || {};
        if (opts.size === undefined) opts.size = this.applet.fontSize || 10;
        return Draw.drawText(area, ctx, text, x, y, hex, opts);
    }

    // Draw text that scrolls right-to-left on a loop when it is wider than
    // the slot: hold at the start, slide until the whole string has passed
    // (a copy follows after a gap), then hold again. Short text is drawn
    // exactly as before.
    _drawMarqueeText(area, ctx, text, x, y, w, hex, opts) {
        opts = opts || {};
        let plain = {};
        for (let k in opts)
            if (k !== 'width' && k !== 'ellipsize' && k !== 'align') plain[k] = opts[k];
        let [fullW, fullH] = this._measureText(area, text, plain);
        if (fullW <= w) {
            plain.width = w;
            plain.ellipsize = true;
            return this._drawText(area, ctx, text, x, y, hex, plain);
        }
        let hold = 1400, speed = 36, gap = 28; // ms, px/s, px
        let travel = fullW + gap;
        // Reset the timeline when the text changes, so a new track starts
        // from its beginning with a full pause.
        let key = text + '\n' + Math.round(fullW);
        if (key !== this._marqueeKey) {
            this._marqueeKey = key;
            this._marqueeStart = Date.now();
        }
        this._marqueeNeeded = true;
        this._startMarqueeTimer();
        let cycle = hold + (travel / speed) * 1000;
        let t = (Date.now() - this._marqueeStart) % cycle;
        let off = t <= hold ? 0 : Math.min(travel, (t - hold) / 1000 * speed);
        ctx.save();
        try {
            ctx.rectangle(x, y - 2, w, fullH + 4);
            ctx.clip();
            this._drawText(area, ctx, text, Math.round(x - off), y, hex, plain);
            this._drawText(area, ctx, text, Math.round(x - off + travel), y, hex, plain);
        } catch (e) { /* ignore */ }
        ctx.restore();
    }

    _startMarqueeTimer() {
        if (this._marqueeTimer || !this._marqueeOpen) return;
        try {
            this._marqueeTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 33, () => {
                // The flag is cleared at the top of each paint and set again
                // only while some title still overflows.
                if (!this._marqueeOpen || !this._marqueeNeeded) {
                    this._marqueeTimer = null;
                    return false;
                }
                try { this.queueRepaint(); } catch (e) { /* ignore */ }
                return true;
            });
        } catch (e) { this._marqueeTimer = null; }
    }

    _paint(area) {
        let ctx = area.get_context();
        this._marqueeNeeded = false;
        let s = global.ui_scale;
        ctx.save();
        ctx.scale(s, s);

        let W = this.w, H = this.h;

        Draw.fillRoundRect(ctx, 0, 0, W, H, 20, Draw.PALETTE.background, 1);

        let hg = this._headerGeom || { m: 12, gap: 8, h: 36 };

        let now = Date.now();
        let slide = null;
        if (this._anim) {
            let t = (now - this._anim.start) / this._animDur;
            if (t >= 1) {
                this._anim = null;
            } else if (t >= 0 && this.getPageCount() > 1) {
                slide = {
                    eased: this._easeOutCubic(t),
                    dir: this._anim.dir,
                    fromId: this._anim.fromId,
                    toId: this._anim.toId
                };
            } else if (t >= 0) {
                this._anim = null;
            }
        }
        let rise = 0;
        if (this._reveal) {
            let t = (now - this._reveal.start) / this._revealDur;
            if (t >= 1) {
                this._reveal = null;
            } else if (t > 0) {
                rise = (1 - this._easeOutCubic(t)) * this._revealTravel;
            }
        }

        if (slide) {
            // The top bar is identical on every page, so it is drawn once
            // and stays put (pageIndex already points at the target, hence
            // the active tab); only the bodies below it glide. Old body
            // exits toward the swipe direction, new body enters from the
            // opposite edge: next (dir +1) glides leftwards.
            this._drawHeader(ctx, area, W, hg.m, hg.h);

            // Confine sliding bodies below the header and inside the card
            // so they pass behind the edges instead of overpainting them.
            let bodyTop = hg.m + hg.h + 4;
            ctx.save();
            try {
                Draw.roundedRect(ctx, 0, 0, W, H, 20);
                ctx.clip();
                ctx.rectangle(0, bodyTop, W, H - bodyTop);
                ctx.clip();
            } catch (e) { /* draw unclipped rather than nothing */ }

            let offOld = -slide.dir * slide.eased * W;
            let offNew = slide.dir * (1 - slide.eased) * W;
            try {
                ctx.save();
                ctx.translate(offOld, 0);
                this._paintPageById(ctx, area, W, H, slide.fromId, true);
                ctx.restore();
            } catch (e) {
                try { ctx.restore(); } catch (e2) { /* ignore */ }
            }
            try {
                ctx.save();
                ctx.translate(offNew, 0);
                this._paintPageById(ctx, area, W, H, slide.toId, true);
                ctx.restore();
            } catch (e) {
                try { ctx.restore(); } catch (e2) { /* ignore */ }
            }
            try { ctx.restore(); } catch (e) { /* ignore */ }
        } else {
            // Entrance reveal and steady state: header rides along with the
            // content (rise) or everything is drawn plainly. Clip to the
            // card so content never spills over the rounded corners.
            ctx.save();
            try {
                Draw.roundedRect(ctx, 0, 0, W, H, 20);
                ctx.clip();
            } catch (e) { /* draw unclipped rather than nothing */ }

            if (rise)
                ctx.translate(0, rise);
            let page = this.currentPage();
            this._paintPageById(ctx, area, W, H, page ? page.id : 'overview', false);
            try { ctx.restore(); } catch (e) { /* ignore */ }
        }
        ctx.restore();
    }

    _tabLayout(headerH) {
        // Uniform slots so labels never shift between pages.
        let n = this.getPageCount();
        if (n <= 0) return [];
        let hg = this._headerGeom || { m: 12, h: 36 };
        let m = hg.m;
        let h = headerH || hg.h;
        // Cap the slot width so two-page setups stay a compact segmented
        // control instead of two enormous pills.
        let tw = Math.min(132, (this.w - 2 * m) / n);
        let startX = m + ((this.w - 2 * m) - tw * n) / 2;
        let rects = [];
        for (let i = 0; i < n; i++)
            rects.push({ x: startX + i * tw, y: m, w: tw, h: h, i: i });
        return rects;
    }

    _tabHitTest(lx, ly) {
        for (let r of this._tabLayout()) {
            if (lx >= r.x && lx <= r.x + r.w && ly >= r.y && ly <= r.y + r.h)
                return r.i;
        }
        return null;
    }

    _drawHeader(ctx, area, W, m, headerH) {
        // Material 3 primary-style tabs: icon + label inside a pill, with
        // the active page filled in the accent color.
        let pages = this._pages();
        let rects = this._tabLayout(headerH);
        if (!rects.length) return;
        let activeIdx = Math.max(0, Math.min(rects.length - 1, this.pageIndex));

        // Fluid pill: while a page switch runs, glide the fill between the
        // old and new tab slots instead of snapping to the target.
        let pillX = rects[activeIdx].x;
        let pillW = rects[activeIdx].w;
        if (this._anim && this._animDur > 0) {
            let p = (Date.now() - this._anim.start) / this._animDur;
            if (p >= 0 && p < 1 &&
                rects[this._anim.fromIdx] && rects[this._anim.toIdx]) {
                let e = this._easeOutCubic(p);
                let a = rects[this._anim.fromIdx], b = rects[this._anim.toIdx];
                pillX = a.x + (b.x - a.x) * e;
                pillW = a.w + (b.w - a.w) * e;
            }
        }
        let pillCenter = pillX + pillW / 2;
        let pillH = headerH - 4;
        Draw.fillRoundRect(ctx, Math.round(pillX + 2), m + 2,
            Math.round(pillW - 4), pillH, pillH / 2, Draw.PALETTE.primary, 1);

        for (let r of rects) {
            let page = pages[r.i];
            let active = r.i === activeIdx;
            // Labels crossfade toward the on-primary color as the pill
            // slides under them, so the color change is not a hard cut.
            let cover = 1 - Math.min(1,
                Math.abs(r.x + r.w / 2 - pillCenter) / (r.w / 2));
            let color = Draw.mixHex(Draw.PALETTE.textVariant,
                Draw.PALETTE.onPrimary, Math.max(0, cover));
            let fs = r.w < 90 ? 8.5 : 9.5;
            let label = page.title;
            let [tw] = this._measureText(area, label,
                { size: fs, font: 'Sans', weight: active ? 'bold' : 'normal' });
            let iconS = 12;
            let contentW = iconS + 5 + tw;
            let sx = r.x + Math.round((r.w - contentW) / 2);
            let cy = m + 2 + pillH / 2;
            this._drawTabIcon(ctx, page.id, sx, Math.round(cy - iconS / 2), iconS, color);
            this._drawText(area, ctx, label, sx + iconS + 5,
                cy - this._measureTextCenter(area, label,
                    { size: fs, weight: active ? 'bold' : 'normal' }),
                color,
                { size: fs, font: 'Sans', weight: active ? 'bold' : 'normal' });
        }
    }

    // Vertical offset (px) from the top of a text layout to the midpoint of
    // its cap/ascender band. Pango layouts carry far more ascent than the
    // visible glyphs, so centering by layout height alone pushes labels low.
    _measureTextCenter(area, text, opts) {
        opts = opts || {};
        let layout = area.create_pango_layout(text);
        layout.set_font_description(imports.gi.Pango.font_description_from_string(
            (opts.font || 'Sans') + ' ' + (opts.weight || 'normal') + ' ' +
            (opts.size || 10) + 'px'));
        let [ink, logical] = layout.get_line(0).get_extents();
        // Both rects are measured relative to the baseline.
        return (-logical.y + ink.y / 2) / imports.gi.Pango.SCALE;
    }

    _drawTabIcon(ctx, id, x, y, s, hex) {
        try {
            if (id === 'summary') {
                // Dashboard: four rounded tiles.
                let q = (s - 2) / 2;
                Draw.fillRoundRect(ctx, x, y, q, q, 1.5, hex, 1);
                Draw.fillRoundRect(ctx, x + q + 2, y, q, q, 1.5, hex, 1);
                Draw.fillRoundRect(ctx, x, y + q + 2, q, q, 1.5, hex, 1);
                Draw.fillRoundRect(ctx, x + q + 2, y + q + 2, q, q, 1.5, hex, 1);
            } else if (id === 'battery') {
                // Battery outline with a level fill.
                let bw = s * 0.76, bh = s * 0.52;
                let by = y + (s - bh) / 2;
                Draw.strokeRoundRect(ctx, x, by, bw, bh, 2, hex, 1, 1.4);
                Draw.fillRoundRect(ctx, x + bw + 1, by + bh * 0.3, 1.6, bh * 0.4, 0.8, hex, 1);
                Draw.fillRoundRect(ctx, x + 2, by + 2, (bw - 4) * 0.6, bh - 4, 1, hex, 1);
            } else if (id === 'media') {
                // Play badge.
                let cx = x + s / 2, cy = y + s / 2, r = s * 0.42;
                Draw.setSourceHex(ctx, hex, 1);
                ctx.setLineWidth(1.3);
                ctx.newPath();
                ctx.arc(cx, cy, r, 0, 2 * Math.PI);
                ctx.stroke();
                ctx.newPath();
                ctx.moveTo(cx - r * 0.25, cy - r * 0.45);
                ctx.lineTo(cx - r * 0.25, cy + r * 0.45);
                ctx.lineTo(cx + r * 0.55, cy);
                ctx.closePath();
                ctx.fill();
            } else {
                // System monitor: three bars.
                let bw = Math.max(2, s * 0.18);
                let gap = (s - 3 * bw) / 2;
                let hs = [0.55, 0.85, 0.42];
                for (let i = 0; i < 3; i++) {
                    let bh = s * hs[i];
                    Draw.fillRoundRect(ctx, x + i * (bw + gap), y + s - bh, bw, bh,
                        bw / 2, hex, 1);
                }
            }
        } catch (e) { /* icon is decorative */ }
    }

};

// Page content lives in dedicated modules; mix their methods in so existing
// calls like this._paintOverview(...) / this._paintBattery(...) keep working.
Object.assign(Dashboard.prototype, SummaryPage, OverviewPage, BatteryPage, MediaPage);
