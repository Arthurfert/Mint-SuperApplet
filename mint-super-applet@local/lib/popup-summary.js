const GLib = imports.gi.GLib;
const Draw = require('./lib/draw');
const Media = require('./lib/media');

// Dense summary page (first/default page) for the Dashboard.
// Mixed into Dashboard.prototype by lib/popup.js via Object.assign.
// Expects the host to provide: this.applet, this._drawText, this._measureText,
// this._mediaData, this._fmtMediaTime,
// this._drawArtPlaceholder.
var SummaryPage = {
    _paintSummary(ctx, area, W, H, skipHeader) {
        let hg = this._headerGeom || { m: 12, gap: 8, h: 36 };
        let m = hg.m, gap = hg.gap, headerH = hg.h;
        if (!skipHeader)
            this._drawHeader(ctx, area, W, m, headerH);

        let bodyX = m;
        let bodyY = m + headerH + gap;
        let bodyW = W - 2 * m;
        let bodyH = H - bodyY - m;
        if (bodyH < 80) bodyH = 80;

        // Three columns mirroring the reference dashboard: clock/weather,
        // system + calendar, and a tall now-playing card.
        let colGap = Math.max(8, Math.round(bodyW * 0.02));
        let leftW = Math.round(bodyW * 0.29);
        let rightW = Math.round(bodyW * 0.30);
        let midW = bodyW - leftW - rightW - 2 * colGap;
        if (midW < 96) {
            // Very narrow popup: trim the side columns so the calendar cells
            // and system rings stay usable.
            let trim = Math.ceil((96 - midW) / 2);
            leftW -= trim;
            rightW -= trim;
            midW = bodyW - leftW - rightW - 2 * colGap;
        }
        let midX = bodyX + leftW + colGap;
        let rightX = midX + midW + colGap;
        rightW = bodyX + bodyW - rightX;

        let weatherH = Math.round(bodyH * 0.36);
        weatherH = Math.max(70, Math.min(weatherH, bodyH - 96));
        if (bodyH < 220)
            weatherH = Math.max(62, Math.round(bodyH * 0.34));
        let clockY = bodyY + weatherH + gap;
        let clockH = bodyY + bodyH - clockY;

        let sysH = Math.round(bodyH * 0.54);
        // The rings cap at 60px, so extra height only adds empty space above
        // the calendar. Give the calendar the rest.
        sysH = Math.max(96, Math.min(sysH, 108, bodyH - 88));
        let calY = bodyY + sysH + gap;
        let calH = bodyY + bodyH - calY;

        this._drawSummaryWeatherCard(ctx, area, bodyX, bodyY, leftW, weatherH);
        this._drawSummaryClockCard(ctx, area, bodyX, clockY, leftW, clockH);
        this._drawSummarySystemCard(ctx, area, midX, bodyY, midW, sysH);
        this._drawSummaryCalendarCard(ctx, area, midX, calY, midW, calH);
        this._drawSummaryMediaCard(ctx, area, rightX, bodyY, rightW, bodyH);
    },

    _summaryCard(ctx, x, y, w, h) {
        Draw.fillRoundRect(ctx, x, y, w, h, Draw.RADIUS, Draw.PALETTE.surface, 1);
    },

    _drawSummaryWeatherCard(ctx, area, x, y, w, h) {
        this._summaryCard(ctx, x, y, w, h);
        let p = Math.max(10, Math.round(w * 0.07));
        let wp = this.applet.providers.weather;
        let weather = wp && wp.data;
        let has = !!(weather && weather.temp !== null &&
            weather.temp !== undefined && isFinite(weather.temp));
        let tempT = has ? Math.round(weather.temp) + '°' : '—';
        let descT = weather && weather.desc
            ? weather.desc
            : (wp && !wp.failed ? 'Loading…' : 'Unavailable');
        let locT = weather && weather.location ? weather.location : '';

        let descS = Math.max(10.5, Math.min(12.5, h * 0.125));
        let locS = Math.max(8.5, descS - 2);
        let descH = Math.round(descS * 1.36);
        let lineY = y + h - p - descH - Math.round(locS * 1.36) - 2;

        let kind = Draw.weatherKind(weather && weather.desc);
        let iconS = Math.min(34, Math.round(h * 0.36), lineY - y - p);
        let iconHex = !has ? Draw.PALETTE.outline
            : (kind === 'clear' || kind === 'partly') ? Draw.PALETTE.tertiary
            : (kind === 'rain' || kind === 'snow' || kind === 'thunder') ? Draw.PALETTE.cyan
            : Draw.PALETTE.textVariant;
        Draw.drawWeatherIcon(ctx, kind, x + p, y + p, Math.max(12, iconS), iconHex);

        let tempS = Math.max(18, Math.min(30, Math.round(h * 0.32)));
        this._drawText(area, ctx, tempT, x + w - p, y + p - 3,
            has ? Draw.PALETTE.text : Draw.PALETTE.outline,
            { size: tempS, weight: 'bold', align: 'right', font: 'Sans' });

        this._drawText(area, ctx, descT, x + p, lineY,
            Draw.PALETTE.textVariant,
            { size: descS, width: w - 2 * p, ellipsize: true, font: 'Sans' });
        if (locT)
            this._drawText(area, ctx, locT, x + p, lineY + descH + 2,
                Draw.PALETTE.textVariant,
                { size: locS, alpha: 0.8, width: w - 2 * p, ellipsize: true, font: 'Sans' });
    },

    _drawSummaryClockCard(ctx, area, x, y, w, h) {
        this._summaryCard(ctx, x, y, w, h);
        let p = Math.max(10, Math.round(w * 0.07));
        let now = null;
        try { now = GLib.DateTime.new_now_local(); } catch (e) { now = null; }

        let timeT = now ? now.format('%H:%M') : '--:--';
        let weekday = now ? now.format('%A') : '';
        if (weekday) weekday = weekday.toLocaleUpperCase();

        let size = Math.max(24, Math.min(64, Math.round(h * 0.34)));
        let maxW = w - 2 * p;
        try {
            let [tw] = this._measureText(area, timeT,
                { size: size, font: 'Sans', weight: 'bold' });
            if (tw > maxW && tw > 0)
                size = Math.max(20, Math.floor(size * maxW / tw));
        } catch (e) { /* keep the fitted size */ }

        let wdH = 14, timeH = Math.round(size * 1.15), dayH = 16;
        let gapA = 7, gapB = 5;
        let groupH = wdH + gapA + timeH + gapB + dayH;
        let top = y + Math.max(0, Math.round((h - groupH) / 2));

        if (weekday)
            this._drawText(area, ctx, weekday, x + w / 2, top,
                Draw.PALETTE.textVariant,
                { size: 10.5, weight: 'bold', align: 'center', font: 'Sans' });

        this._drawText(area, ctx, timeT, x + w / 2, top + wdH + gapA,
            Draw.PALETTE.text,
            { size: size, weight: 'bold', align: 'center', font: 'Sans' });

        let dayT = '';
        if (now) {
            try {
                dayT = now.format('%e %B').replace(/ {2,}/g, ' ').trim();
            } catch (e) { dayT = ''; }
            if (dayT) dayT = dayT.charAt(0).toLocaleUpperCase() + dayT.slice(1);
        }
        if (dayT)
            this._drawText(area, ctx, dayT, x + w / 2,
                top + wdH + gapA + timeH + gapB,
                Draw.PALETTE.textVariant,
                { size: 12, align: 'center', font: 'Sans' });
    },

    _drawSummarySystemCard(ctx, area, x, y, w, h) {
        this._summaryCard(ctx, x, y, w, h);
        let p = 10;

        let items = [];
        try {
            let cpu = this.applet.providers.cpu;
            items.push({ label: 'CPU', pct: cpu.lastTotal || 0, color: Draw.PALETTE.primary });
        } catch (e) { /* ignore */ }
        try {
            let mem = this.applet.providers.mem.data;
            if (mem && mem.total)
                items.push({ label: 'MEM', pct: mem.usedPct || 0, color: Draw.PALETTE.cyan });
        } catch (e) { /* ignore */ }
        try {
            // GPU load, or CPU temperature when no GPU load is available.
            let gpu = this.applet.providers.gpu;
            let load = gpu ? gpu.load : null;
            if (load !== null && load !== undefined && isFinite(load)) {
                items.push({ label: 'GPU', pct: load, color: Draw.PALETTE.secondary });
            } else {
                let t = this.applet.providers.temp.cpu;
                if (t !== null && t !== undefined && isFinite(t))
                    items.push({
                        label: 'TEMP',
                        pct: t,
                        text: Math.round(t) + '°',
                        color: t <= 60 ? Draw.PALETTE.cyan
                             : t <= 80 ? Draw.PALETTE.tertiary
                             : Draw.PALETTE.error
                    });
            }
        } catch (e) { /* ignore */ }
        if (!items.length) {
            this._drawText(area, ctx, 'No stats', x + w / 2, y + h / 2,
                Draw.PALETTE.outline,
                { size: 9.5, align: 'center', font: 'Sans' });
            return;
        }

        let n = items.length;
        let gapX = 6;
        let availH = h - 2 * p;
        let slotW = (w - 2 * p - (n - 1) * gapX) / n;
        let d = Math.round(Math.min(slotW, availH - 14));
        d = Math.max(30, Math.min(60, d));
        let blockH = d + 13;
        let cy = y + p + Math.max(0, Math.round((availH - blockH) / 2)) + d / 2;
        let totalW = n * d + (n - 1) * gapX;
        let cx = x + Math.round((w - totalW) / 2) + d / 2;
        let thk = Math.max(4, Math.round(d * 0.11));
        let pctS = Math.max(8, Math.round(d * 0.23));
        let lblS = d < 42 ? 7 : 8;

        for (let it of items) {
            Draw.drawRing(ctx, cx, cy, d / 2, thk,
                Math.max(0, Math.min(1, (it.pct || 0) / 100)),
                it.color, Draw.PALETTE.surfaceHigh);
            let valT = it.text !== undefined ? it.text
                : (it.unknown ? '—' : Math.round(it.pct) + '%');
            this._drawText(area, ctx, valT,
                cx, cy - Math.round(pctS * 0.62), Draw.PALETTE.text,
                { size: pctS, weight: 'bold', align: 'center', font: 'Sans' });
            this._drawText(area, ctx, it.label, cx, cy + d / 2 + 3,
                Draw.PALETTE.textVariant,
                { size: lblS, align: 'center', font: 'Sans' });
            cx += d + gapX;
        }
    },

    _drawSummaryCalendarCard(ctx, area, x, y, w, h) {
        this._summaryCard(ctx, x, y, w, h);
        let p = 10;
        let now = null;
        try { now = GLib.DateTime.new_now_local(); } catch (e) { now = null; }

        let monthT = '';
        if (now) {
            try { monthT = now.format('%B %Y') || ''; } catch (e) { monthT = ''; }
            if (monthT) monthT = monthT.charAt(0).toLocaleUpperCase() + monthT.slice(1);
        }
        this._drawText(area, ctx, monthT, x + p, y + 6,
            Draw.PALETTE.textVariant,
            { size: 9.5, weight: 'bold', font: 'Sans' });
        if (!now) return;

        let first = now.add_days(-(now.get_day_of_month() - 1));
        // GLib weeks start on Monday (1); Sunday is 7.
        let weekStart = this.applet.weekStartDay === 'sunday' ? 7 : 1;
        let offset = (first.get_day_of_week() - weekStart + 7) % 7;
        let weekFirst = first.add_days(-offset);
        let days = first.add_months(1).add_days(-1).get_day_of_month();
        let rows = Math.ceil((offset + days) / 7);
        let titleH = 22, weekdayH = 12;
        let gridTop = y + titleH + weekdayH;
        let gridH = Math.max(12, h - titleH - weekdayH - p);
        let cw = (w - 2 * p) / 7;
        let ch = gridH / Math.max(1, rows);
        let fs = Math.max(6.5, Math.min(10, ch * 0.62, cw * 0.55));
        let today = now.get_day_of_month();

        for (let i = 0; i < 7; i++) {
            let label = '';
            try { label = weekFirst.add_days(i).format('%a').substring(0, 2); }
            catch (e) { label = ''; }
            this._drawText(area, ctx, label, x + p + cw * i + cw / 2,
                y + titleH + 2, Draw.PALETTE.textVariant,
                { size: 7, align: 'center', font: 'Sans' });
        }

        for (let day = 1; day <= days; day++) {
            let idx = offset + day - 1;
            let cx = x + p + cw * (idx % 7) + cw / 2;
            let cy = gridTop + ch * Math.floor(idx / 7) + ch / 2;
            let isToday = day === today;
            if (isToday) {
                let pillH = Math.max(5, Math.min(ch - 1, 16));
                Draw.fillRoundRect(ctx, cx - cw / 2 + 2, cy - pillH / 2,
                    cw - 4, pillH, pillH / 2, Draw.PALETTE.primary, 1);
            }
            this._drawText(area, ctx, String(day), cx,
                cy - Math.round(fs * 0.62),
                isToday ? Draw.PALETTE.onPrimary : Draw.PALETTE.text,
                { size: fs, align: 'center', font: 'Sans',
                  weight: isToday ? 'bold' : 'normal' });
        }
    },

    _drawSummaryMediaCard(ctx, area, x, y, w, h) {
        this._summaryCard(ctx, x, y, w, h);
        let p = Math.max(10, Math.round(w * 0.07));
        let d = this._mediaData();
        let has = !!(d && d.hasPlayer);
        let info = d || {};

        let artTop = y + p;
        let artS = Math.min(w - 2 * p, h - (artTop - y) - 72);
        artS = Math.max(40, Math.round(artS));
        let artX = x + Math.round((w - artS) / 2);

        let artOk = false;
        try {
            if (info.artPixbuf)
                artOk = Media.drawArtwork(ctx, info.artPixbuf, artX, artTop, artS, 14);
        } catch (e) { artOk = false; }
        if (!artOk)
            this._drawArtPlaceholder(ctx, artX, artTop, artS, 14);

        let artBottom = artTop + artS;
        let infoX = x + p;
        let infoW = w - 2 * p;
        let title = info.title || (has ? 'Nothing playing' : 'No media');
        this._drawMarqueeText(area, ctx, title, infoX, artBottom + 8, infoW,
            Draw.PALETTE.text, { size: 11.5, weight: 'bold', font: 'Sans' });
        if (info.artist)
            this._drawText(area, ctx, info.artist, infoX, artBottom + 26,
                Draw.PALETTE.textVariant,
                { size: 9.5, width: infoW, ellipsize: true, font: 'Sans' });
        if (info.album && h > 250)
            this._drawText(area, ctx, info.album, infoX, artBottom + 42,
                Draw.PALETTE.textVariant,
                { size: 8.5, alpha: 0.75, width: infoW, ellipsize: true, font: 'Sans' });

        let barY = y + h - p - 4;
        let barW = infoW;
        Draw.fillRoundRect(ctx, infoX, barY, barW, 4, 2,
            Draw.PALETTE.surfaceHigh, 1);
        let frac = info.lengthU > 0
            ? Math.max(0, Math.min(1, info.positionU / info.lengthU))
            : 0;
        if (frac > 0.005)
            Draw.fillRoundRect(ctx, infoX, barY, Math.max(4, barW * frac), 4, 2,
                Draw.PALETTE.primary, 1);
        this._drawText(area, ctx, this._fmtMediaTime(info.positionU),
            infoX, barY - 13, Draw.PALETTE.textVariant,
            { size: 7.5, font: 'Sans' });
        this._drawText(area, ctx, this._fmtMediaTime(info.lengthU),
            infoX + barW, barY - 13, Draw.PALETTE.textVariant,
            { size: 7.5, align: 'right', font: 'Sans' });
    },

};
