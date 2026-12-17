const Pango = imports.gi.Pango;
const PangoCairo = imports.gi.PangoCairo;

var PALETTE = {
    // Material 3 Expressive, dark scheme with a cool violet tint.
    // Harmonized with settings: color-background/surface/surface-high/text/
    // text-variant/primary/secondary/tertiary/cyan/error.
    background:           '#121018',
    surface:              '#1f1b29',
    surfaceHigh:          '#2e2940',
    surfaceLow:           '#18141f',
    surfaceHighest:       '#3b3550',
    text:                 '#ece6f7',
    textVariant:          '#c9c0dd',
    outline:              '#948da5',
    outlineVariant:       '#453f56',
    primary:              '#7c3aed',
    onPrimary:            '#ffffff',
    primaryContainer:     '#4c1d95',
    secondary:            '#e879f9',
    secondaryContainer:   '#701a75',
    tertiary:             '#fb923c',
    tertiaryContainer:    '#9a3412',
    error:                '#ff6b6b',
    cyan:                 '#22d3ee',
    purple:               '#a78bfa',
    success:              '#34d399',
};
// Shared Material 3 Expressive card corner radius.
var RADIUS = 18;
// legacy aliases for backward compatibility (old palette names)
PALETTE.surfaceContainer = PALETTE.surface;
PALETTE.surfaceContainerHigh = PALETTE.surfaceHigh;
PALETTE.surfaceContainerLow = PALETTE.surfaceLow;
PALETTE.surfaceContainerHst = PALETTE.surfaceHighest;
PALETTE.onSurface = PALETTE.text;
PALETTE.onSurfaceVariant = PALETTE.textVariant;
PALETTE.onBackground = PALETTE.text;

function hexToRgba(hex, alpha) {
    if (alpha === undefined) alpha = 1;
    let h = hex.replace('#', '');
    if (h.length === 3)
        h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    else if (h.length === 4)
        h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2] + h[3] + h[3];
    // #rrggbbaa: the two trailing bytes carry the alpha channel.
    if (h.length === 8) {
        alpha = parseInt(h.substring(6), 16) / 255;
        h = h.substring(0, 6);
    }
    return [
        parseInt(h.substring(0, 2), 16) / 255,
        parseInt(h.substring(2, 4), 16) / 255,
        parseInt(h.substring(4, 6), 16) / 255,
        alpha
    ];
}

function normalizeHex(color) {
    if (typeof color !== 'string') return null;
    color = color.trim();
    let m;
    if ((m = color.match(/^#([0-9a-f]{3})$/i)))
        return '#' + m[1].split('').map(c => c + c).join('');
    if ((m = color.match(/^#([0-9a-f]{4})$/i)))
        return '#' + m[1].split('').map(c => c + c).join('');
    if ((m = color.match(/^#([0-9a-f]{6})$/i)) || (m = color.match(/^#([0-9a-f]{8})$/i)))
        return '#' + m[1];
    if ((m = color.match(/^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/i))) {
        let c = [m[1], m[2], m[3]].map(v => {
            let n = parseFloat(v);
            n = Math.round(n > 1 ? n : n * 255);
            n = Math.max(0, Math.min(255, n));
            return ('0' + n.toString(16)).slice(-2);
        });
        let out = '#' + c.join('');
        if (m[4] !== undefined) {
            let av = m[4].endsWith('%')
                ? Math.max(0, Math.min(100, parseFloat(m[4]))) / 100
                : Math.max(0, Math.min(1, parseFloat(m[4])));
            out += ('0' + Math.round(av * 255).toString(16)).slice(-2);
        }
        return out;
    }
    return null;
}

function setSourceHex(ctx, hex, alpha) {
    ctx.setSourceRGBA.apply(ctx, hexToRgba(hex, alpha));
}

function rgba(hex, alpha) {
    let c = hexToRgba(hex, alpha === undefined ? 1 : alpha);
    return 'rgba(' + Math.round(c[0] * 255) + ',' + Math.round(c[1] * 255) + ',' +
           Math.round(c[2] * 255) + ',' + c[3] + ')';
}

function mixHex(a, b, t) {
    // Per-channel blend for animated text/icon colors; alpha channels blend too.
    t = Math.max(0, Math.min(1, t));
    let ca = normalizeHex(a), cb = normalizeHex(b);
    if (!ca || !cb) return t < 0.5 ? a : b;
    let out = '#';
    let c1 = hexToRgba(ca), c2 = hexToRgba(cb);
    for (let i = 0; i < 4; i++) {
        let v = Math.max(0, Math.min(255,
            Math.round(c1[i] * 255 + (c2[i] * 255 - c1[i] * 255) * t)));
        out += ('0' + v.toString(16)).slice(-2);
    }
    return out;
}

function roundedRect(ctx, x, y, w, h, r) {
    if (r > w / 2) r = w / 2;
    if (r > h / 2) r = h / 2;
    if (r < 0) r = 0;
    ctx.newPath();
    ctx.moveTo(x + r, y);
    ctx.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
    ctx.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
    ctx.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
    ctx.arc(x + r, y + r, r, Math.PI, 1.5 * Math.PI);
    ctx.closePath();
}

function fillRoundRect(ctx, x, y, w, h, r, hex, alpha) {
    roundedRect(ctx, x, y, w, h, r);
    setSourceHex(ctx, hex, alpha === undefined ? 1 : alpha);
    ctx.fill();
}

function strokeRoundRect(ctx, x, y, w, h, r, hex, alpha, lineWidth) {
    roundedRect(ctx, x, y, w, h, r);
    setSourceHex(ctx, hex, alpha === undefined ? 1 : alpha);
    ctx.setLineWidth(lineWidth || 1);
    ctx.stroke();
}

function drawSparkline(ctx, values, x, y, w, h, hex, opts) {
    opts = opts || {};
    if (!values || values.length < 2 || w < 4 || h < 4) return;
    let lineWidth = opts.lineWidth || 1.6;
    let fillAlpha = opts.fillAlpha !== undefined ? opts.fillAlpha : 0.18;
    let max = opts.max;
    if (max === undefined) {
        max = 1;
        for (let i = 0; i < values.length; i++)
            if (values[i] > max) max = values[i];
    }
    if (max <= 0) max = 1;
    let step = w / (values.length - 1);
    let pts = [];
    for (let i = 0; i < values.length; i++) {
        let v = values[i] / max;
        if (v < 0) v = 0;
        if (v > 1) v = 1;
        pts.push([x + i * step, y + h - v * h]);
    }
    ctx.save();
    roundedRect(ctx, x, y, w, h, opts.clipRadius || 3);
    ctx.clip();

    if (fillAlpha > 0) {
        ctx.newPath();
        ctx.moveTo(pts[0][0], y + h);
        for (let i = 0; i < pts.length; i++)
            ctx.lineTo(pts[i][0], pts[i][1]);
        ctx.lineTo(pts[pts.length - 1][0], y + h);
        ctx.closePath();
        let grad = null;
        try {
            grad = ctx.createLinearGradient(x, y, x, y + h);
            let c = hexToRgba(hex, fillAlpha);
            grad.addColorStop(0, c);
            grad.addColorStop(1, [c[0], c[1], c[2], 0]);
        } catch (e) {
            grad = null;
        }
        if (grad) ctx.setSource(grad);
        else setSourceHex(ctx, hex, fillAlpha);
        ctx.fill();
    }

    ctx.newPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++)
        ctx.lineTo(pts[i][0], pts[i][1]);
    setSourceHex(ctx, hex, 1);
    ctx.setLineWidth(lineWidth);
    ctx.setLineJoin(1);
    ctx.setLineCap(1);
    ctx.stroke();
    ctx.restore();
}

function drawStackedGraph(ctx, seriesList, colors, x, y, w, h, opts) {
    opts = opts || {};
    if (!seriesList || !seriesList.length || w < 4 || h < 4) return;
    let n = 0;
    for (let i = 0; i < seriesList.length; i++) {
        if (seriesList[i] && seriesList[i].length > n) n = seriesList[i].length;
    }
    if (n === 0) return;
    // normalize lengths: pad shorter series with 0 or repeat last? use 0
    // also need at least 2 points for area; if n==1 duplicate the single point
    let normalized = [];
    for (let i = 0; i < seriesList.length; i++) {
        let arr = seriesList[i] || [];
        let out = new Array(n);
        for (let j = 0; j < n; j++) {
            if (j < arr.length) out[j] = arr[j];
            else out[j] = arr.length ? arr[arr.length - 1] : 0;
            if (!isFinite(out[j]) || out[j] < 0) out[j] = 0;
        }
        normalized.push(out);
    }
    let m = normalized.length;
    // if only one point, fake a second point to allow area draw
    let drawN = n;
    let step = 0;
    if (n < 2) {
        drawN = 2;
        step = w;
        // extend arrays to length 2 with duplicate value
        for (let i = 0; i < m; i++) normalized[i] = [normalized[i][0], normalized[i][0]];
    } else {
        step = w / (n - 1);
    }

    let max = opts.max;
    if (max === undefined) {
        max = 1;
        for (let j = 0; j < drawN; j++) {
            let sum = 0;
            for (let i = 0; i < m; i++) sum += normalized[i][j];
            if (sum > max) max = sum;
        }
    }
    if (max <= 0) max = 1;

    // precompute cumulative fractions per time point
    let cum = [];
    for (let i = 0; i < m; i++) cum.push(new Array(drawN));
    for (let j = 0; j < drawN; j++) {
        let running = 0;
        for (let i = 0; i < m; i++) {
            running += normalized[i][j] / max;
            if (running < 0) running = 0;
            if (running > 1) running = 1;
            cum[i][j] = running;
        }
    }

    ctx.save();
    roundedRect(ctx, x, y, w, h, opts.clipRadius !== undefined ? opts.clipRadius : 8);
    ctx.clip();

    // draw from bottom layer (index 0) upwards; bottom layer's bottom is y+h
    // fills are translucent, borders (top edge of each stack + topmost) are opaque
    let fillAlpha = opts.fillAlpha !== undefined ? opts.fillAlpha : 0.28;
    let borderAlpha = opts.borderAlpha !== undefined ? opts.borderAlpha : 1;
    let borderWidth = opts.borderWidth !== undefined ? opts.borderWidth : 1.1;
    for (let i = 0; i < m; i++) {
        let top = cum[i];
        let bottom = i === 0 ? null : cum[i - 1];
        ctx.newPath();
        // top edge left->right
        for (let j = 0; j < drawN; j++) {
            let px = x + j * step;
            let py = y + h - top[j] * h;
            if (j === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
        }
        // bottom edge right->left
        for (let j = drawN - 1; j >= 0; j--) {
            let px = x + j * step;
            let py;
            if (bottom) py = y + h - bottom[j] * h;
            else py = y + h;
            ctx.lineTo(px, py);
        }
        ctx.closePath();
        let hex = colors[i % colors.length];
        setSourceHex(ctx, hex, fillAlpha);
        ctx.fill();
    }
    // draw borders on top of each stack (including topmost) with opaque stroke
    if (opts.stroke !== false) {
        for (let i = 0; i < m; i++) {
            let top = cum[i];
            ctx.newPath();
            for (let j = 0; j < drawN; j++) {
                let px = x + j * step;
                let py = y + h - top[j] * h;
                if (j === 0) ctx.moveTo(px, py);
                else ctx.lineTo(px, py);
            }
            let hex = colors[i % colors.length];
            setSourceHex(ctx, hex, borderAlpha);
            ctx.setLineWidth(borderWidth);
            ctx.setLineJoin(1);
            ctx.setLineCap(1);
            ctx.stroke();
        }
    }
    ctx.restore();

    // optional grid overlay
    if (opts.grid) {
        ctx.save();
        ctx.setLineWidth(0.6);
        setSourceHex(ctx, PALETTE.outlineVariant, 0.18);
        // horizontal lines at 25/50/75%
        for (let f of [0.25, 0.5, 0.75]) {
            let py = y + h - f * h;
            ctx.newPath();
            ctx.moveTo(x, py);
            ctx.lineTo(x + w, py);
            ctx.stroke();
        }
        ctx.restore();
    }
}

function drawRing(ctx, cx, cy, outerR, thickness, fraction, hex, trackHex) {
    let f = Math.max(0, Math.min(1, fraction));
    let innerR = Math.max(0, outerR - thickness);
    let midR = innerR + thickness / 2;
    ctx.setLineCap(1);
    ctx.setLineWidth(thickness);
    ctx.newPath();
    setSourceHex(ctx, trackHex, 1);
    ctx.arc(cx, cy, midR, 0, 2 * Math.PI);
    ctx.stroke();
    if (f > 0.0005) {
        ctx.newPath();
        setSourceHex(ctx, hex, 1);
        ctx.arc(cx, cy, midR, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * f);
        ctx.stroke();
    }
}

function drawText(area, ctx, text, x, y, hex, opts) {
    opts = opts || {};
    let layout = area.create_pango_layout(text);
    let family = opts.font || 'Sans';
    let weight = opts.weight || 'normal';
    let size = opts.size || 10;
    let desc = Pango.font_description_from_string(family + ' ' + weight + ' ' + size + 'px');
    layout.set_font_description(desc);
    if (opts.width)
        layout.set_width(opts.width * 1024);
    if (opts.ellipsize)
        layout.set_ellipsize(Pango.EllipsizeMode.END);
    let [pw, ph] = layout.get_pixel_size();
    let dw = opts.width || pw;
    let dx = x;
    if (opts.align === 'center') dx = x - dw / 2;
    else if (opts.align === 'right') dx = x - dw;
    setSourceHex(ctx, hex, opts.alpha === undefined ? 1 : opts.alpha);
    PangoCairo.update_layout(ctx, layout);
    ctx.moveTo(Math.round(dx), Math.round(y));
    PangoCairo.show_layout(ctx, layout);
    return { width: pw, height: ph };
}

// Map an Open-Meteo style weather description to a coarse icon kind.
function weatherKind(desc) {
    let d = (desc || '').toLowerCase();
    if (d.indexOf('thunder') >= 0) return 'thunder';
    if (d.indexOf('snow') >= 0 || d.indexOf('sleet') >= 0 ||
        d.indexOf('blizzard') >= 0 || d.indexOf('ice') >= 0) return 'snow';
    if (d.indexOf('rain') >= 0 || d.indexOf('drizzle') >= 0 ||
        d.indexOf('shower') >= 0) return 'rain';
    if (d.indexOf('fog') >= 0 || d.indexOf('mist') >= 0) return 'fog';
    if (d.indexOf('partly') >= 0) return 'partly';
    if (d.indexOf('cloud') >= 0 || d.indexOf('overcast') >= 0) return 'cloud';
    if (d.indexOf('clear') >= 0 || d.indexOf('sun') >= 0) return 'clear';
    return 'unknown';
}

// Outlined Cairo weather icons. Kept in one place so each condition reads
// the same weight and finish across the dashboard and the panel.
function drawWeatherIcon(ctx, kind, x, y, s, hex) {
    let px = f => x + f * s, py = f => y + f * s;
    let cloud = (bx, by, bw, bh) => {
        let cx = f => bx + f * bw, cy = f => by + f * bh;
        ctx.newPath();
        ctx.moveTo(cx(0.26), cy(0.82));
        ctx.curveTo(cx(0.06), cy(0.82), cx(0.05), cy(0.58), cx(0.22), cy(0.52));
        ctx.curveTo(cx(0.20), cy(0.28), cx(0.50), cy(0.20), cx(0.60), cy(0.42));
        ctx.curveTo(cx(0.72), cy(0.28), cx(0.96), cy(0.42), cx(0.90), cy(0.62));
        ctx.curveTo(cx(1.00), cy(0.78), cx(0.86), cy(0.88), cx(0.74), cy(0.82));
        ctx.closePath();
        ctx.stroke();
    };
    let sun = (sx, sy, r) => {
        ctx.newPath();
        ctx.arc(sx, sy, r, 0, 2 * Math.PI);
        ctx.stroke();
        ctx.newPath();
        for (let i = 0; i < 8; i++) {
            let a = i * Math.PI / 4;
            ctx.moveTo(sx + Math.cos(a) * r * 1.45, sy + Math.sin(a) * r * 1.45);
            ctx.lineTo(sx + Math.cos(a) * r * 1.95, sy + Math.sin(a) * r * 1.95);
        }
        ctx.stroke();
    };
    let flake = (fx, fy, r) => {
        ctx.newPath();
        for (let i = 0; i < 3; i++) {
            let a = i * Math.PI / 3;
            ctx.moveTo(fx - Math.cos(a) * r, fy - Math.sin(a) * r);
            ctx.lineTo(fx + Math.cos(a) * r, fy + Math.sin(a) * r);
        }
        ctx.stroke();
    };

    ctx.save();
    ctx.setLineWidth(Math.max(1.4, s * 0.085));
    ctx.setLineCap(1);
    ctx.setLineJoin(1);

    // Clouds stay neutral in combined icons (partly cloudy, rain, snow,
    // thunder) while the sun or precipitation keeps the condition color.
    let grayCloud = hex === PALETTE.outline ? hex : PALETTE.textVariant;
    let use = (h) => setSourceHex(ctx, h, 1);

    if (kind === 'clear') {
        use(hex);
        sun(px(0.5), py(0.5), s * 0.20);
    } else if (kind === 'partly') {
        use(hex);
        sun(px(0.32), py(0.30), s * 0.145);
        use(grayCloud);
        cloud(px(0.04), py(0.34), s * 0.92, s * 0.58);
    } else if (kind === 'rain' || kind === 'snow' || kind === 'thunder') {
        use(grayCloud);
        cloud(x, y + s * 0.02, s, s * 0.68);
        use(hex);
        if (kind === 'rain') {
            ctx.newPath();
            for (let f of [0.28, 0.50, 0.72]) {
                ctx.moveTo(px(f), py(0.76));
                ctx.lineTo(px(f - 0.06), py(0.96));
            }
            ctx.stroke();
        } else if (kind === 'snow') {
            for (let f of [0.28, 0.50, 0.72])
                flake(px(f), py(0.86), s * 0.075);
        } else {
            ctx.newPath();
            ctx.moveTo(px(0.56), py(0.68));
            ctx.lineTo(px(0.44), py(0.85));
            ctx.lineTo(px(0.54), py(0.85));
            ctx.lineTo(px(0.45), py(1.0));
            ctx.stroke();
        }
    } else if (kind === 'fog') {
        use(hex);
        ctx.newPath();
        for (let i = 0; i < 4; i++) {
            let fy = 0.25 + i * 0.17;
            let inset = i % 2 ? 0.04 : 0.14;
            ctx.moveTo(px(inset), py(fy));
            ctx.lineTo(px(1 - inset), py(fy));
        }
        ctx.stroke();
    } else if (kind === 'cloud') {
        use(grayCloud);
        cloud(x, y + s * 0.10, s, s * 0.80);
    } else {
        use(hex);
        ctx.newPath();
        ctx.arc(px(0.5), py(0.5), s * 0.19, 0, 2 * Math.PI);
        ctx.stroke();
        ctx.newPath();
        ctx.arc(px(0.5), py(0.5), Math.max(1, s * 0.035), 0, 2 * Math.PI);
        ctx.stroke();
    }
    ctx.restore();
}

function formatBytes(bytes, rate) {
    let b = bytes;
    if (!isFinite(b) || b < 0) b = 0;
    let unit = rate ? ['B/s', 'KB/s', 'MB/s', 'GB/s', 'TB/s']
                    : ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    let val = b;
    while (val >= 1024 && i < unit.length - 1) {
        val /= 1024;
        i++;
    }
    let out = val >= 100 ? String(Math.round(val)) : val.toFixed(1);
    return out + ' ' + unit[i];
}

function formatBytesShort(bytes) {
    let b = bytes;
    if (!isFinite(b) || b < 0) b = 0;
    let units = ['B', 'K', 'M', 'G', 'T'];
    let i = 0;
    while (b >= 1024 && i < units.length - 1) {
        b /= 1024;
        i++;
    }
    return (b >= 100 ? String(Math.round(b)) : b.toFixed(1)) + units[i];
}

function formatUptime(seconds) {
    if (!isFinite(seconds) || seconds < 0) return '';
    let h = Math.floor(seconds / 3600);
    let m = Math.floor((seconds % 3600) / 60);
    if (h > 0) return h + 'h ' + m + 'm';
    return m + 'm';
}
