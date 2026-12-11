const Gio = imports.gi.Gio;

const REPO = 'Arthurfert/Mint-SuperApplet';
const API_URL = 'https://api.github.com/repos/' + REPO + '/releases/latest';
var RELEASE_URL = 'https://github.com/' + REPO + '/releases/latest';

function _toString(bytes) {
    if (bytes === null || bytes === undefined) return null;
    if (typeof bytes === 'string') return bytes;
    try {
        if (typeof bytes.get_data === 'function')
            bytes = bytes.get_data();
        return new TextDecoder('utf-8').decode(bytes);
    } catch (e) {
        return null;
    }
}

// First numeric run of the tag: v1.0.2 / release-1.0.2 -> [1, 0, 2].
function _parseVersion(tag) {
    let m = String(tag || '').match(/(\d+(?:\.\d+)*)/);
    return m ? m[1].split('.').map(Number) : null;
}

var isNewer = function(latest, current) {
    let a = _parseVersion(latest);
    let b = _parseVersion(current);
    if (!a || !b) return false;
    let n = Math.max(a.length, b.length);
    for (let i = 0; i < n; i++) {
        let x = a[i] || 0;
        let y = b[i] || 0;
        if (x !== y) return x > y;
    }
    return false;
};

// Calls back with the latest release tag, or null when offline / not found.
var checkRelease = function(callback) {
    let proc = null;
    try {
        proc = Gio.Subprocess.new(
            ['curl', '-sS', '--max-time', '8', '-H', 'User-Agent: Mint-SuperApplet', API_URL],
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
    } catch (e) {
        callback(null);
        return;
    }
    proc.communicate_async(null, null, (p, res) => {
        let tag = null;
        try {
            let r = p.communicate_finish(res);
            if (p.get_successful() && r && r[1]) {
                let data = JSON.parse(_toString(r[1]));
                if (data && data.tag_name) tag = String(data.tag_name);
            }
        } catch (e) { tag = null; }
        callback(tag);
    });
};
